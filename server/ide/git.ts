// Read-only git for the workbench: branch, changed files, and a file's
// committed text for the diff view. Nothing here stages, commits or
// switches branches. GIT_OPTIONAL_LOCKS=0 keeps `status` from taking the
// index lock a bot's own git command may need at the same moment.
import { execFile } from "node:child_process";

import { gitAvailable } from "../git-cli.ts";
import { normalizeRel } from "./safe-path.ts";

const MAX_STATUS_FILES = 5_000;

async function git(root: string, args: string[], opts: { maxBuffer?: number; timeout?: number } = {}): Promise<{ ok: boolean; stdout: string }> {
  if (!(await gitAvailable())) return { ok: false, stdout: "" };
  return new Promise((resolve) => {
    execFile("git", ["-C", root, ...args], {
      timeout: opts.timeout ?? 5_000,
      maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      windowsHide: true,
    }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? "") }));
  });
}

export interface GitFileStatus {
  path: string;
  /** porcelain XY: index then worktree; "?" untracked, "!" ignored */
  index: string;
  worktree: string;
  /** the old name of a rename */
  from?: string;
}

export interface GitStatus {
  repo: boolean;
  branch?: string;
  detached?: boolean;
  ahead?: number;
  behind?: number;
  files: GitFileStatus[];
  truncated?: boolean;
}

/** Parse `git status --porcelain=v1 -z -b`, paths made relative to the
 * workspace (which may be a sub-folder of the repository). */
export function parseStatus(raw: string, prefix: string): Omit<GitStatus, "repo"> {
  const records = raw.split("\0");
  const out: Omit<GitStatus, "repo"> = { files: [] };
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    if (!record) continue;
    if (record.startsWith("## ")) {
      const head = record.slice(3);
      const detached = head.startsWith("HEAD (no branch)");
      const branch = detached ? "HEAD" : head.replace(/^No commits yet on /, "").split("...")[0]!.split(" ")[0]!;
      out.branch = branch;
      if (detached) out.detached = true;
      const ahead = /ahead (\d+)/.exec(head);
      const behind = /behind (\d+)/.exec(head);
      if (ahead) out.ahead = Number(ahead[1]);
      if (behind) out.behind = Number(behind[1]);
      continue;
    }
    const index = record[0]!;
    const worktree = record[1]!;
    let path = record.slice(3);
    let from: string | undefined;
    // a rename or copy is followed by its old path as its own record
    if (index === "R" || index === "C") from = records[++i];
    if (prefix) {
      if (!path.startsWith(prefix)) continue;
      path = path.slice(prefix.length);
      if (from?.startsWith(prefix)) from = from.slice(prefix.length);
    }
    if (out.files.length >= MAX_STATUS_FILES) { out.truncated = true; break; }
    out.files.push({ path: path.replace(/\/$/, ""), index, worktree, ...(from ? { from } : {}) });
  }
  return out;
}

export async function gitStatus(root: string): Promise<GitStatus> {
  const prefix = await git(root, ["rev-parse", "--show-prefix"], { timeout: 2_000 });
  if (!prefix.ok) return { repo: false, files: [] };
  const status = await git(root, ["status", "--porcelain=v1", "-z", "-b", "--untracked-files=normal", "--", "."]);
  if (!status.ok) return { repo: true, files: [] };
  return { repo: true, ...parseStatus(status.stdout, prefix.stdout.trim()) };
}

/** The file as committed at HEAD, or null when it is new or not in git. */
export async function headText(root: string, rel: string): Promise<string | null> {
  const path = normalizeRel(rel);
  if (!path) return null;
  // `./` makes the path relative to -C, not to the repository root.
  const result = await git(root, ["show", `HEAD:./${path}`], { maxBuffer: 6 * 1024 * 1024 });
  return result.ok ? result.stdout : null;
}
