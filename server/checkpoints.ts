// Per-turn workspace checkpoints: a shadow git repository per bot+folder.
//
// Before a turn's engine can touch files, the working folder is snapshotted
// into a shadow repo at DATA_DIR/checkpoints/<botId>/<sha256(cwd)[..16]>/.git.
// The user's own .git (if the folder is a repository) is never read, written,
// or locked: every git call runs with GIT_DIR pointing at the shadow repo and
// GIT_WORK_TREE pointing at the folder, so the shadow index is the only index
// involved — and git always skips directories named .git when walking a work
// tree, so the user's repository internals are invisible to the snapshot.
//
// Restore is redo-friendly on purpose: it commits a safety point, then moves
// the index and work tree back with `git restore --source` + `git clean -fd`
// while HEAD keeps the safety point — so the state just replaced is the one
// retained checkpoint, and "undo the undo" is one more restore. Ignored/excluded files
// (node_modules, .env, media) are never snapshotted and never removed by one.
//
// A folder keeps one checkpoint unless the caller asks for history (folders
// open in the ASTER IDE, whose timeline lists earlier turns): then the newest
// MAX_HISTORY stay reachable through refs under HISTORY_REFS.
//
// Failure policy: checkpointing is best-effort convenience, never load-bearing.
// Any git failure disables the feature for that bot for the rest of the
// session and logs — nothing here ever throws into the turn path.
//
// Adapted from the checkpoint designs of Cline, Roo-Code, and Gemini CLI
// (all Apache-2.0): the per-call GIT_DIR/GIT_WORK_TREE/GIT_CONFIG_* env
// override and restore shape follow Gemini CLI's gitService, the sanitized
// GIT_* env list and the exclude categories follow Roo-Code's checkpoint
// service, and the snapshot-before-every-turn cadence follows Cline.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, parse, resolve } from "node:path";

import { DATA_DIR } from "./config.ts";
import { normalizeRel } from "./ide/safe-path.ts";

export const CHECKPOINTS_DIR = join(DATA_DIR, "checkpoints");

export type Checkpoint = { hash: string; at: number; label: string };
export type RestoreResult = { ok: true } | { ok: false; error: string };

/** Full sha1 hex only. The API hands out full hashes; accepting anything
 * looser would let arbitrary revspecs ("HEAD~3", "main@{u}") reach git. */
const COMMIT_HASH = /^[0-9a-f]{40}$/;

const HISTORY_REFS = "refs/aster/history";
export const MAX_HISTORY = 30;
/** The largest file a checkpoint hands back as text. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// What a checkpoint deliberately does not carry. Restores must never delete
// these either: `git clean -fd` (without -x) leaves ignored files alone, so
// everything listed here survives a rollback untouched. Categories follow
// Roo-Code's checkpoint excludes: VCS internals, dependency trees, build
// output, caches, logs, secrets, media, archives, databases, model weights.
const EXCLUDES = `# ASTER checkpoint excludes — never snapshotted, never removed by restore
.git/
.svn/
.hg/
node_modules/
bower_components/
.pnpm-store/
.venv/
venv/
.direnv/
__pycache__/
.pytest_cache/
.mypy_cache/
.ruff_cache/
.tox/
.gradle/
Pods/
dist/
build/
out/
.next/
.nuxt/
.output/
.svelte-kit/
target/
coverage/
.cache/
.parcel-cache/
.turbo/
.vite/
.terraform/
*.log
logs/
*.tmp
*.swp
.DS_Store
Thumbs.db
*.env*
.env
.env.*
*.pem
*.key
*.jpg
*.jpeg
*.png
*.gif
*.bmp
*.tiff
*.webp
*.ico
*.icns
*.psd
*.mp3
*.wav
*.flac
*.ogg
*.mp4
*.mov
*.avi
*.mkv
*.webm
*.zip
*.tar
*.gz
*.tgz
*.bz2
*.xz
*.7z
*.rar
*.jar
*.iso
*.dmg
*.sqlite
*.sqlite3
*.db
*.parquet
*.onnx
*.safetensors
*.gguf
`;

// gpgsign off: the user's global config may demand signing, and a shadow
// commit must never block on a passphrase prompt. Automatic GC stays off:
// explicit GC runs inside the same serialization as snapshot/restore, after
// their source objects are no longer needed.
const GITCONFIG = "[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n";

/** One failed git call disables checkpoints for that bot until restart —
 * a broken shadow repo must cost the user one log line, not a failed turn. */
const disabledBots = new Set<string>();

function disable(botId: string, message: string): void {
  disabledBots.add(botId);
  console.warn(`workspace checkpoints disabled for bot ${botId} this session: ${message}`);
}

// probed once: either the system has a usable git or checkpoints stay off
let gitProbe: Promise<boolean> | null = null;
function gitAvailable(): Promise<boolean> {
  gitProbe ??= new Promise((resolveProbe) => {
    execFile("git", ["--version"], { windowsHide: true, timeout: 5_000 }, (err) => resolveProbe(!err));
  });
  return gitProbe;
}

/** Folders a checkpoint must never be taken in: missing paths, the sprawling
 * personal folders (home, Desktop, Documents, Downloads), and the filesystem
 * root — snapshotting those would trawl unbounded personal data into a repo,
 * and a restore's `git clean -fd` there would be an act of vandalism. */
export function refusalReason(cwd: string): string | null {
  if (!isAbsolute(cwd)) return "the working folder must be an absolute path";
  const requested = resolve(cwd);
  let stat;
  let dir: string;
  try {
    stat = statSync(requested);
    dir = realpathSync.native(requested);
  } catch {
    return "the working folder does not exist";
  }
  if (!stat.isDirectory()) return "the working folder is not a folder";
  // Compare canonical paths too: otherwise /tmp/home-link -> $HOME bypasses
  // the refusal while git still follows the symlink into the protected tree.
  // The native realpath also settles Windows' spellings of one folder —
  // c:\users\me, C:\Users\me\DOCUME~1 — and names compare case-insensitively
  // there, as turn-resources.ts does for workspace claims.
  const same = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (dir === parse(dir).root) return "checkpoints are not taken at the filesystem root";
  const requestedHome = resolve(homedir());
  const home = existsSync(requestedHome) ? realpathSync.native(requestedHome) : requestedHome;
  if (same(requested, requestedHome) || same(dir, home)) return "checkpoints are not taken in the home folder";
  for (const name of ["Desktop", "Documents", "Downloads"]) {
    const requestedProtected = join(requestedHome, name);
    const protectedDir = existsSync(requestedProtected) ? realpathSync.native(requestedProtected) : requestedProtected;
    if (same(requested, requestedProtected) || same(dir, protectedDir)) {
      return `checkpoints are not taken in the ${name} folder`;
    }
  }
  return null;
}

function shadowDir(botId: string, cwd: string): string {
  const key = createHash("sha256").update(resolve(cwd)).digest("hex").slice(0, 16);
  return join(CHECKPOINTS_DIR, botId, key);
}

function gitEnv(shadow: string, cwd: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // Git has several redirection/config environment variables beyond the
  // common GIT_DIR set (for example GIT_COMMON_DIR and GIT_CONFIG_KEY_*).
  // None are needed by a local shadow repo, so clear the complete namespace
  // before installing the small, explicit environment below.
  for (const name of Object.keys(env)) {
    if (name.startsWith("GIT_")) delete env[name];
  }
  env.GIT_DIR = join(shadow, ".git");
  env.GIT_WORK_TREE = resolve(cwd);
  env.GIT_CONFIG_GLOBAL = join(shadow, "gitconfig");
  env.GIT_CONFIG_SYSTEM = join(shadow, "gitconfig_empty");
  env.GIT_AUTHOR_NAME = "ASTER Checkpoint";
  env.GIT_AUTHOR_EMAIL = "checkpoint@openmausbot.local";
  env.GIT_COMMITTER_NAME = "ASTER Checkpoint";
  env.GIT_COMMITTER_EMAIL = "checkpoint@openmausbot.local";
  return env;
}

/** Run one git command against the shadow repo. cwd is the WORK TREE — the
 * "." pathspec in add/restore resolves relative to it. A hung git (index
 * lock, dead network filesystem) would otherwise jam the per-repo queue for
 * the whole session, so every call carries a hard timeout. */
function runGit(args: string[], cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    signal?.throwIfAborted();
    execFile(
      "git",
      args,
      { cwd, env, signal, windowsHide: true, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) rejectPromise(new Error(`git ${args[0]}: ${(stderr || err.message).trim().slice(0, 400)}`));
        else resolvePromise(stdout);
      },
    );
  });
}

/** `git diff --cached --quiet`: is there anything staged beyond HEAD? Used
 * instead of `status --porcelain` emptiness on purpose — a nested repo with
 * a dirty work tree shows up in status forever while staging nothing, which
 * would either commit empty churn every turn or fail the commit outright. */
function hasStagedChanges(cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolvePromise, rejectPromise) => {
    signal?.throwIfAborted();
    execFile(
      "git",
      ["diff", "--cached", "--quiet", "--ignore-submodules=dirty"],
      { cwd, env, signal, windowsHide: true, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        if (err === null) resolvePromise(false);
        else if (err.code === 1) resolvePromise(true);
        else rejectPromise(new Error(`git diff: ${(stderr || err.message).trim().slice(0, 400)}`));
      },
    );
  });
}

// One operation at a time per shadow repo: snapshots and restores against the
// same folder queue behind each other (git's index lock would fail the loser
// anyway — this turns a crash into a wait). The stored tail never rejects, so
// one failed operation can't poison the queue.
const chains = new Map<string, Promise<void>>();
function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const tail = chains.get(key) ?? Promise.resolve();
  const run = tail.then(fn);
  chains.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/** Create the shadow repo on first use; self-heal its config files on every
 * use (they are tiny, and rewriting them lets exclude-list updates reach
 * shadows that already exist). The base commit is an EMPTY marker so HEAD
 * always resolves — it is filtered from listings and refused as a restore
 * target, because "restore to empty" on a user's own project folder would
 * delete their files. */
async function ensureShadow(cwd: string, env: NodeJS.ProcessEnv, shadow: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  mkdirSync(shadow, { recursive: true, mode: 0o700 });
  writeFileSync(join(shadow, "gitconfig"), GITCONFIG, { mode: 0o600 });
  writeFileSync(join(shadow, "gitconfig_empty"), "", { mode: 0o600 });
  if (!existsSync(join(shadow, ".git", "HEAD"))) {
    // --template= keeps the user's init.templateDir hooks/config out
    await runGit(["init", "--initial-branch=main", "--template="], cwd, env, signal);
  }
  mkdirSync(join(shadow, ".git", "info"), { recursive: true });
  writeFileSync(join(shadow, ".git", "info", "exclude"), EXCLUDES);
  // Cargo and other tools can put caches outside conventional target/ or
  // build/ paths. Honor the standard tag even for previously indexed caches.
  const tags = (await runGit(["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "**/CACHEDIR.TAG"], cwd, env, signal)).split("\0");
  const cachePatterns = new Set<string>();
  for (const tag of tags) {
    if (!tag.includes("/") || /[\r\n]/.test(tag)) continue;
    try {
      const path = join(cwd, tag);
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.size > 4096) continue;
      if (!readFileSync(path, "utf8").startsWith("Signature: 8a477f597d28d172789f06886806bc55")) continue;
      const directory = tag.slice(0, -"CACHEDIR.TAG".length);
      cachePatterns.add("/" + directory.replace(/[\\*?[\]#! ]/g, "\\$&"));
    } catch {
      // A disappearing/unreadable tag is not evidence that a path is a cache.
    }
  }
  writeFileSync(join(shadow, ".git", "info", "exclude"), EXCLUDES + [...cachePatterns].join("\n") + "\n");
  try {
    await runGit(["rev-parse", "--verify", "HEAD"], cwd, env, signal);
  } catch {
    // brand-new repo (or a crash between init and first commit)
    await runGit(["commit", "--no-verify", "--allow-empty", "-m", "checkpoint base"], cwd, env, signal);
  }
}

/** Refs of the checkpoints kept besides HEAD, newest first: their names
 * start with the time they were recorded. */
async function historyRefs(cwd: string, env: NodeJS.ProcessEnv): Promise<Array<{ ref: string; hash: string }>> {
  const out = await runGit(["for-each-ref", "--sort=-refname", "--format=%(refname) %(objectname)", HISTORY_REFS], cwd, env);
  return out.split("\n").filter(Boolean).map((line) => {
    const [ref = "", hash = ""] = line.split(" ");
    return { ref, hash };
  });
}

/** Keep `hash` reachable after HEAD moves on, and let go of the oldest. */
async function recordHistory(cwd: string, env: NodeJS.ProcessEnv, hash: string): Promise<void> {
  const kept = await historyRefs(cwd, env);
  if (kept[0]?.hash === hash) return;
  await runGit(["update-ref", `${HISTORY_REFS}/${String(Date.now()).padStart(15, "0")}-${hash}`, hash], cwd, env);
  await dropHistory(cwd, env, kept.slice(MAX_HISTORY - 1));
}

async function dropHistory(cwd: string, env: NodeJS.ProcessEnv, refs: ReadonlyArray<{ ref: string }>): Promise<void> {
  for (const { ref } of refs) await runGit(["update-ref", "-d", ref], cwd, env);
}

type CommitResult = { hash: string; complete: boolean };

/** Capture fully before advancing HEAD. A partial add must never replace
 * the last usable checkpoint or authorize removal of its objects. */
async function commitAll(cwd: string, env: NodeJS.ProcessEnv, label: string, signal?: AbortSignal): Promise<CommitResult> {
  const previous = (await runGit(["rev-parse", "HEAD"], cwd, env, signal)).trim();
  try {
    // Rebuild only the shadow index so newly ignored/cache-tagged files stop
    // pinning old blobs; no user index or work-tree file is changed.
    await runGit(["read-tree", "--empty"], cwd, env, signal);
    await runGit(["add", "-A", "--ignore-errors", "."], cwd, env, signal);
  } catch {
    return { hash: previous, complete: false };
  }
  const changed = await hasStagedChanges(cwd, env, signal);
  const base = (await runGit(["rev-list", "--max-parents=0", "HEAD"], cwd, env, signal)).trim();
  const count = (await runGit(["rev-list", "--count", "HEAD"], cwd, env, signal)).trim();
  if (!changed && Number(count) <= 2) return { hash: previous, complete: true };
  const tree = (await runGit(["write-tree"], cwd, env, signal)).trim();
  const message = changed ? label : (await runGit(["show", "-s", "--format=%B", "HEAD"], cwd, env, signal)).trim();
  // Parent only the empty marker, never the previous snapshot: keeping the
  // previous commit as an ancestor would retain every old tree indefinitely.
  const hash = (await runGit(["commit-tree", tree, "-p", base, "-m", message], cwd, env, signal)).trim();
  await runGit(["update-ref", "HEAD", hash, previous], cwd, env, signal);
  return { hash, complete: true };
}

async function collectObsolete(cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  // No caller may still need the previous tree. In particular, restore runs
  // this only AFTER using its source; the safety checkpoint stays reachable.
  try {
    await runGit(["reflog", "expire", "--expire=now", "--all"], cwd, env);
    await runGit(["gc", "--prune=now", "--quiet"], cwd, env);
  } catch {
    // A busy/full disk must not hide an otherwise usable restore point.
    console.warn("checkpoint cleanup deferred; the latest restore point is preserved");
  }
}

/** Snapshot the folder. Returns the checkpoint hash, or null when the
 * feature is off for this bot, git is missing, or the folder is refused.
 * `history` keeps earlier checkpoints too (up to MAX_HISTORY); without it
 * the new one replaces them all.
 * Never throws — this is called fire-and-forget on the turn path. */
export async function snapshot(
  botId: string,
  cwd: string,
  label: string,
  signal?: AbortSignal,
  { history = false }: { history?: boolean } = {},
): Promise<string | null> {
  if (signal?.aborted) return null;
  if (disabledBots.has(botId)) return null;
  if (!(await gitAvailable())) return null;
  if (refusalReason(cwd) !== null) return null;
  try {
    const worktree = realpathSync(resolve(cwd));
    const shadow = shadowDir(botId, worktree);
    return await serialize(shadow, async () => {
      const env = gitEnv(shadow, worktree);
      await ensureShadow(worktree, env, shadow, signal);
      const result = await commitAll(worktree, env, label, signal);
      if (!result.complete) return null;
      if (history) await recordHistory(worktree, env, result.hash);
      else await dropHistory(worktree, env, await historyRefs(worktree, env));
      await collectObsolete(worktree, env);
      return result.hash;
    });
  } catch (e) {
    if (!signal?.aborted) disable(botId, e instanceof Error ? e.message : String(e));
    return null;
  }
}

export interface CheckpointDiff {
  changed: string[];
  added: string[];
  deleted: string[];
}

/** Diff the settled workspace without replacing its pre-turn restore point.
 * Staging is confined to the shadow index; the user's files and Git are untouched. */
export async function diffWorkingTree(botId: string, cwd: string, fromHash: string, signal?: AbortSignal): Promise<CheckpointDiff | null> {
  if (signal?.aborted || !COMMIT_HASH.test(fromHash)) return null;
  if (disabledBots.has(botId) || !(await gitAvailable()) || refusalReason(cwd) !== null) return null;
  try {
    const worktree = realpathSync(resolve(cwd));
    const shadow = shadowDir(botId, worktree);
    const env = gitEnv(shadow, worktree);
    return await serialize(shadow, async () => {
      await stageWorkingTree(worktree, env, shadow, signal);
      const diff: CheckpointDiff = { changed: [], added: [], deleted: [] };
      for (const { status, path } of await nameStatus(["--cached", fromHash], worktree, env, signal)) diff[status].push(path);
      return diff;
    });
  } catch {
    return null;
  }
}

/** Put the folder as it is now into the shadow index, and only there. */
async function stageWorkingTree(cwd: string, env: NodeJS.ProcessEnv, shadow: string, signal?: AbortSignal): Promise<void> {
  await ensureShadow(cwd, env, shadow, signal);
  await runGit(["read-tree", "--empty"], cwd, env, signal);
  await runGit(["add", "-A", "--ignore-errors", "."], cwd, env, signal);
}

async function nameStatus(range: string[], cwd: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Array<{ status: keyof CheckpointDiff; path: string }>> {
  const out = await runGit(["diff", "--name-status", "--no-renames", "-z", ...range], cwd, env, signal);
  const fields = out.split("\0").filter((field) => field.length > 0);
  const files: Array<{ status: keyof CheckpointDiff; path: string }> = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const letter = fields[i]!;
    files.push({ status: letter.startsWith("A") ? "added" : letter.startsWith("D") ? "deleted" : "changed", path: fields[i + 1]! });
  }
  return files;
}

export interface CheckpointFileChange {
  path: string;
  status: keyof CheckpointDiff;
  /** Line counts; absent for a binary file. */
  additions?: number;
  deletions?: number;
}

/** What changed from one checkpoint to another or, without `to`, to the
 * folder as it is now. Null when there is nothing to compare: an unknown
 * hash, a refused folder, or checkpoints being off. */
export async function diffBetween(botId: string, cwd: string, from: string, to?: string, signal?: AbortSignal): Promise<CheckpointFileChange[] | null> {
  if (to !== undefined && !COMMIT_HASH.test(to)) return null;
  return readShadow(botId, cwd, from, async (worktree, env, shadow) => {
    if (to === undefined) await stageWorkingTree(worktree, env, shadow, signal);
    const range = to === undefined ? ["--cached", from] : [from, to];
    const files: CheckpointFileChange[] = await nameStatus(range, worktree, env, signal);
    const counts = new Map<string, { additions: number; deletions: number }>();
    for (const row of (await runGit(["diff", "--numstat", "--no-renames", "-z", ...range], worktree, env, signal)).split("\0")) {
      const [additions = "", deletions = "", ...path] = row.split("\t");
      // a binary file counts as "-"
      if (/^\d+$/.test(additions)) counts.set(path.join("\t"), { additions: Number(additions), deletions: Number(deletions) });
    }
    return files.map((file) => ({ ...file, ...counts.get(file.path) }));
  });
}

export type CheckpointFile =
  | { kind: "text"; content: string }
  | { kind: "missing" | "binary" | "tooLarge" };

/** One file as it was at a checkpoint. `rel` is a workspace path and is
 * judged like every other one (throws IdePathError). Null when the
 * checkpoint itself cannot be read. */
export async function fileAt(botId: string, cwd: string, hash: string, rel: string): Promise<CheckpointFile | null> {
  const path = normalizeRel(rel);
  return readShadow(botId, cwd, hash, async (worktree, env): Promise<CheckpointFile> => {
    // "<mode> <type> <object> <size>\t<path>"; literal so a name like
    // "[id].tsx" or ":x" is a name, not a pattern.
    const [entry = ""] = (await runGit(["--literal-pathspecs", "ls-tree", "-l", "-z", hash, "--", path], worktree, env)).split("\0");
    const [, type, object, size] = entry.split("\t")[0]!.split(/\s+/);
    if (type !== "blob" || !object) return { kind: "missing" };
    if (Number(size) > MAX_FILE_BYTES) return { kind: "tooLarge" };
    const content = await runGit(["cat-file", "blob", object], worktree, env);
    return content.slice(0, 8000).includes("\0") ? { kind: "binary" } : { kind: "text", content };
  });
}

/** Run a read against an existing checkpoint, in turn with the writers. A
 * failed read answers null and never switches checkpoints off. */
async function readShadow<T>(
  botId: string,
  cwd: string,
  hash: string,
  read: (worktree: string, env: NodeJS.ProcessEnv, shadow: string) => Promise<T>,
): Promise<T | null> {
  if (!COMMIT_HASH.test(hash) || !(await checkpointsEnabled(botId, cwd))) return null;
  try {
    const worktree = realpathSync(resolve(cwd));
    const shadow = shadowDir(botId, worktree);
    if (!existsSync(join(shadow, ".git", "HEAD"))) return null;
    const env = gitEnv(shadow, worktree);
    return await serialize(shadow, async () => {
      await runGit(["cat-file", "-e", `${hash}^{commit}`], worktree, env);
      return await read(worktree, env, shadow);
    });
  } catch {
    return null;
  }
}

/** The usable checkpoints, newest first: the latest one, plus earlier ones
 * where history is kept (and legacy history until the next snapshot). Empty
 * when nothing was ever snapshotted (listing never creates the shadow repo).
 * The empty base marker is omitted — it is not a state anyone should return to. */
export async function listCheckpoints(botId: string, cwd: string): Promise<Checkpoint[]> {
  if (disabledBots.has(botId)) return [];
  if (!(await gitAvailable())) return [];
  if (refusalReason(cwd) !== null) return [];
  try {
    const worktree = realpathSync(resolve(cwd));
    const shadow = shadowDir(botId, worktree);
    if (!existsSync(join(shadow, ".git", "HEAD"))) return [];
    return await serialize(shadow, async () => {
      const env = gitEnv(shadow, worktree);
      const kept = (await historyRefs(worktree, env)).map(({ hash }) => hash);
      // the only commit without a parent is the empty base marker
      const out = await runGit(["log", "--date-order", "--min-parents=1", "--format=%H%x09%ct%x09%s", "HEAD", ...kept], worktree, env);
      const lines = out.split("\n").filter((line) => line.trim() !== "");
      return lines.flatMap((line) => {
        const [hash, seconds, ...subject] = line.split("\t");
        if (!hash || !COMMIT_HASH.test(hash)) return [];
        return [{ hash, at: Number(seconds) * 1000, label: subject.join("\t") }];
      });
    });
  } catch (e) {
    disable(botId, e instanceof Error ? e.message : String(e));
    return [];
  }
}

/** Can this bot take/restore checkpoints in this folder right now? */
export async function checkpointsEnabled(botId: string, cwd: string): Promise<boolean> {
  return !disabledBots.has(botId) && (await gitAvailable()) && refusalReason(cwd) === null;
}

/** Move the folder's files back to a checkpoint. The current state is
 * committed first ("before restore"), so the restore itself shows up as a
 * checkpoint and can be undone; HEAD never moves backwards, only forward
 * over the "restored" commit. Excluded and gitignored files are untouched. */
export async function restore(botId: string, cwd: string, hash: string): Promise<RestoreResult> {
  if (disabledBots.has(botId)) {
    return { ok: false, error: "checkpoints are disabled for this bot until the app restarts (an earlier snapshot failed — see the server log)" };
  }
  if (!(await gitAvailable())) return { ok: false, error: "git is not installed on this machine" };
  const reason = refusalReason(cwd);
  if (reason !== null) return { ok: false, error: reason };
  if (!COMMIT_HASH.test(hash)) return { ok: false, error: "hash must be a full 40-character checkpoint hash" };
  try {
    const worktree = realpathSync(resolve(cwd));
    const shadow = shadowDir(botId, worktree);
    if (!existsSync(join(shadow, ".git", "HEAD"))) {
      return { ok: false, error: "no checkpoints exist for this folder" };
    }
    return await serialize(shadow, async (): Promise<RestoreResult> => {
      const env = gitEnv(shadow, worktree);
      try {
        await runGit(["cat-file", "-e", `${hash}^{commit}`], worktree, env);
      } catch {
        return { ok: false, error: "no such checkpoint" };
      }
      const base = (await runGit(["rev-list", "--max-parents=0", "HEAD"], worktree, env)).trim();
      if (base === hash) return { ok: false, error: "that is the empty base marker, not a checkpoint" };
      // safety point: whatever is about to be overwritten becomes restorable
      await ensureShadow(worktree, env, shadow);
      const keepsHistory = (await historyRefs(worktree, env)).length > 0;
      const safety = await commitAll(worktree, env, "before restore");
      if (!safety.complete) {
        return {
          ok: false,
          error: "restore stopped because some current files could not be added to the safety checkpoint",
        };
      }
      if (keepsHistory) await recordHistory(worktree, env, safety.hash);
      // Index AND work tree move to the source; HEAD stays put. --staged
      // matters: with a work-tree-only restore, a file that exists in the
      // source but not in the index (deleted in a later checkpoint, now
      // resurrected) would be untracked the moment restore recreates it —
      // and the clean below would delete it right back. Restoring the index
      // too makes clean blind to everything the checkpoint owns; what clean
      // then sweeps is exactly the strays the safety commit could not stage
      // (unreadable files, add races) — never ignored/excluded files (no -x).
      await runGit(["restore", "--source", hash, "--staged", "--worktree", "--", "."], worktree, env);
      await runGit(["clean", "-fd"], worktree, env);
      // Retain the pre-restore safety point (and the history, where kept),
      // not another copy of the state now on disk. Reset only the shadow index so it cannot pin old blobs.
      await runGit(["read-tree", "HEAD"], worktree, env);
      await collectObsolete(worktree, env);
      return { ok: true };
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    disable(botId, message);
    return { ok: false, error: `restore failed: ${message}` };
  }
}
