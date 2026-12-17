// Updates for builds Squirrel.Mac cannot update in place.
//
// Squirrel.Mac only accepts an update whose code signature satisfies the
// running app's designated requirement. A Developer ID build has a stable
// one; an ad-hoc build's requirement is its own cdhash, which every new build
// changes, so an in-place update of an unsigned ASTER can never succeed.
// Those builds update another way, in this order:
//
//   1. "dmg": the newest GitHub release of asteragent1011-cyber/ASTER-Main is
//      newer than this app and carries ASTER-<version>-<arch>.dmg → download it to
//      ~/Downloads with progress, then open it (macOS mounts it and shows the
//      drag-to-Applications window).
//   2. "source": no newer release, but this Mac has a clone of the repo on its
//      main branch, whose origin/main moved past the commit this app was built from → pull,
//      install, `pnpm package:dmg`, and swap the built app into
//      /Applications, then offer a restart.
//
// Everything that touches the network, git, the file system or a child
// process is injected, so the decisions are unit tested
// (electron/update-fallback.test.mjs) without any of them.
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

/** Public, binaries only; electron-builder.yml names the same repo. */
export const UPDATE_REPO = { owner: "asteragent1011-cyber", repo: "ASTER-Main" };
/** The source repo. Clones made before it was renamed still say ASTER. */
const SOURCE_REPO_PATTERN = /github\.com[:/]asteragent1011-cyber\/ASTER(?:-DEV)?(?:\.git)?\/?$/i;

// ── versions & releases ────────────────────────────────────────────────

/** Numeric semver compare; prerelease tags sort before the release. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre = ""] = String(v).replace(/^v/i, "").split("-", 2);
    return { parts: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre < right.pre ? -1 : 1;
}

export function dmgAssetName(version, arch) {
  return `ASTER-${String(version).replace(/^v/i, "")}-${arch}.dmg`;
}

/** The newest published release, or null when there is none (a fresh repo
 * and a private one both answer 404 to an anonymous client). */
export async function latestRelease({ fetchImpl = fetch, repo = UPDATE_REPO } = {}) {
  const response = await fetchImpl(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "ASTER-updater" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for the latest release`);
  const body = await response.json();
  return {
    version: String(body.tag_name ?? "").replace(/^v/i, ""),
    assets: Array.isArray(body.assets)
      ? body.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url, size: asset.size }))
      : [],
  };
}

/** The dmg to offer, or null when the release is not newer or has none for
 * this architecture. */
export function newerDmg(release, currentVersion, arch) {
  if (!release?.version || compareVersions(release.version, currentVersion) <= 0) return null;
  const name = dmgAssetName(release.version, arch);
  const asset = release.assets.find((candidate) => candidate.name === name);
  return asset ? { version: release.version, name, url: asset.url, size: asset.size } : null;
}

/** Stream a download to `dest` through a `.part` file, so a cut-off
 * transfer never leaves something that looks like a finished dmg. */
export async function downloadToFile({ url, dest, onProgress = () => {}, fetchImpl = fetch, expectedSize }) {
  const response = await fetchImpl(url, { headers: { "user-agent": "ASTER-updater" }, redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || expectedSize || 0;
  const partial = `${dest}.part`;
  const out = createWriteStream(partial);
  let received = 0;
  try {
    for await (const chunk of response.body) {
      received += chunk.length;
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
      if (total) onProgress(Math.min(100, (received / total) * 100));
    }
    await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  } catch (error) {
    out.destroy();
    rmSync(partial, { force: true });
    throw error;
  }
  if (total && received !== total) {
    rmSync(partial, { force: true });
    throw new Error(`download incomplete: ${received} of ${total} bytes`);
  }
  renameSync(partial, dest);
  return dest;
}

export function downloadsPath(name, home = homedir()) {
  return join(home, "Downloads", name);
}

// ── signing ────────────────────────────────────────────────────────────

/** From `codesign -dv --verbose=2 <app>` (it writes to stderr). */
export function isDeveloperIdSigned(codesignOutput) {
  return /^Authority=Developer ID Application:/m.test(codesignOutput ?? "");
}

// ── source builds ──────────────────────────────────────────────────────

/** Where a clone of the repo usually lives on the user's Mac. An explicit
 * ASTER_SOURCE_DIR wins. */
export function sourceCandidates(env = process.env, home = homedir()) {
  return [
    env.ASTER_SOURCE_DIR,
    ...["Projects", "Developer", "Code", "."].flatMap((folder) => [
      join(home, folder, "ASTER"),
      join(home, folder, "ASTER-DEV"),
    ]),
  ].filter(Boolean);
}

export function isAsterRemote(url) {
  return SOURCE_REPO_PATTERN.test(String(url ?? "").trim());
}

/** The first candidate an update can be built from: a git clone of the source
 * repo on main. A clone on another branch holds someone's work in progress. */
export async function findSourceClone({ candidates = sourceCandidates(), git, exists = existsSync }) {
  for (const dir of candidates) {
    if (!exists(join(dir, ".git")) || !exists(join(dir, "package.json"))) continue;
    try {
      if (!isAsterRemote(await git(dir, ["remote", "get-url", "origin"]))) continue;
      if ((await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"])).trim() === "main") return dir;
    } catch {
      // not a usable clone; keep looking
    }
  }
  return null;
}

/** Whether origin/main has commits this app was not built from. Fetches
 * first. Unknown build commit (an app built before builds were stamped)
 * counts as behind whenever origin/main differs from it. */
export async function sourceUpdate({ dir, buildCommit, git }) {
  await git(dir, ["fetch", "--quiet", "origin", "main"]);
  const remote = (await git(dir, ["rev-parse", "origin/main"])).trim();
  if (buildCommit && remote.startsWith(buildCommit)) return null;
  const subject = (await git(dir, ["log", "-1", "--format=%s", "origin/main"])).trim();
  return { commit: remote, short: remote.slice(0, 8), subject };
}

/** The steps of a source update, in order. Each has a label for the card. */
export function sourceSteps(arch) {
  return [
    { id: "branch", label: "Checking your clone…", command: "git", args: ["rev-parse", "--abbrev-ref", "HEAD"] },
    { id: "pull", label: "Pulling from GitHub…", command: "git", args: ["pull", "--ff-only", "origin", "main"] },
    { id: "install", label: "Installing packages…", command: "pnpm", args: ["install", "--frozen-lockfile"] },
    { id: "build", label: "Building new .dmg…", command: "pnpm", args: ["package:dmg", "--arch", arch] },
  ];
}

export function builtAppPath(dir, arch) {
  return join(dir, "release-next", arch === "arm64" ? "mac-arm64" : "mac", "ASTER.app");
}

/**
 * Run the source steps, then swap the built app into place. `run` executes
 * one step and resolves with its stdout (rejecting with the output tail on
 * failure); `onStep` reports progress for the card.
 */
export async function runSourceUpdate({ dir, arch, run, onStep, swap, target = "/Applications/ASTER.app", exists = existsSync }) {
  for (const step of sourceSteps(arch)) {
    onStep(step);
    const output = await run(step, dir);
    if (step.id === "branch" && output.trim() !== "main") {
      throw new Error(`Your ASTER clone at ${dir} is on "${output.trim()}". Switch it to main to build updates.`);
    }
  }
  const built = builtAppPath(dir, arch);
  if (!exists(built)) throw new Error(`the build finished but ${built} is missing`);
  onStep({ id: "swap", label: "Installing to Applications…" });
  await swap(built, target);
  return target;
}

/**
 * Replace `target` with `built` so a failure at any point leaves a working
 * app at `target`: copy next to it, verify, then two renames; the old app
 * goes to the Trash, never deleted.
 */
export async function swapApplication(built, target, {
  copy,
  verify,
  rename = renameSync,
  remove = (path) => rmSync(path, { recursive: true, force: true }),
  exists = existsSync,
  trashDir = join(homedir(), ".Trash"),
  now = Date.now,
}) {
  const folder = dirname(target);
  const staged = join(folder, `.${basename(target, ".app")}-update-${now()}.app`);
  await copy(built, staged);
  try {
    await verify(staged);
  } catch (error) {
    remove(staged);
    throw error;
  }
  const previous = join(folder, `.${basename(target, ".app")}-previous-${now()}.app`);
  const hadPrevious = exists(target);
  if (hadPrevious) rename(target, previous);
  try {
    rename(staged, target);
  } catch (error) {
    if (hadPrevious) rename(previous, target);
    remove(staged);
    throw error;
  }
  if (hadPrevious) {
    try {
      rename(previous, join(trashDir, `ASTER-${now()}.app`));
    } catch {
      // the Trash may refuse (another volume, permissions): leave the hidden
      // copy rather than delete it, and say where it is in the log
    }
  }
  return target;
}

// ── process helpers (real implementations) ─────────────────────────────

/** Run a command, streaming nothing to the UI but keeping a tail for errors. */
export function runCommand(command, args, { cwd, env, log = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let tail = "";
    const keep = (chunk) => {
      const text = chunk.toString();
      log(text);
      tail = (tail + text).slice(-2000);
    };
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      keep(chunk);
    });
    child.stderr.on("data", keep);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else {
        const last = tail.trim().split("\n").slice(-3).join(" ").slice(0, 300);
        reject(new Error(`${command} ${args.join(" ")} failed (exit ${code})${last ? `: ${last}` : ""}`));
      }
    });
  });
}

/** The commit a packaged app was built from (stamped by package:dmg). */
export function readBuildCommit(appPath) {
  try {
    return JSON.parse(readFileSync(join(appPath, "package.json"), "utf8")).asterBuildCommit ?? null;
  } catch {
    return null;
  }
}
