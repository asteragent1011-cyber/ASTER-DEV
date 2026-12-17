// Files inside an IDE workspace: one folder level at a time (never the whole
// tree), text reads with a version tag, and saves that refuse to overwrite a
// change someone else (usually a bot) made since the editor read the file.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, existsSync, type Dirent } from "node:fs";
import { dirname, extname } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { gitAvailable } from "../git-cli.ts";
import { IdePathError, resolveInRoot } from "./safe-path.ts";

export const MAX_READ_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
/** Pictures the editor previews. Not SVG: it is text (the editor opens it as
 * source) and can carry scripts, so it is never served as an image. */
const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};
export const MAX_ENTRIES_PER_FOLDER = 2_000;
/** Never listed: git's own store and Finder litter. */
const HIDDEN = new Set([".git", ".DS_Store", "Thumbs.db"]);
/** Listed but never expanded on their own, and dimmed like ignored files. */
export const HEAVY_FOLDERS = new Set(["node_modules", "dist", "release", "release-next", ".next", "build", "target", ".venv", "__pycache__"]);

export interface TreeEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
  /** gitignored, or a heavy build/dependency folder */
  ignored?: boolean;
}

export class IdeFileConflict extends Error {
  readonly current: { etag: string; content: string } | null;
  constructor(current: { etag: string; content: string } | null) {
    super("the file changed on disk since it was opened");
    this.current = current;
  }
}

export function etagOf(content: Buffer, mtimeMs: number): string {
  return `${Math.floor(mtimeMs)}-${content.length}-${createHash("sha1").update(content).digest("hex").slice(0, 16)}`;
}

/** NUL in the first 8 KB is how git and editors call a file binary. */
export function looksBinary(content: Buffer): boolean {
  const end = Math.min(content.length, 8000);
  for (let i = 0; i < end; i++) if (content[i] === 0) return true;
  return false;
}

function entryKind(entry: Dirent, abs: string): "dir" | "file" | null {
  if (entry.isDirectory()) return "dir";
  if (entry.isFile()) return "file";
  if (entry.isSymbolicLink()) {
    try {
      const stat = statSync(abs);
      return stat.isDirectory() ? "dir" : stat.isFile() ? "file" : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Which of these workspace-relative paths git ignores. Empty when the
 * folder is not a repository or git is missing; never throws. */
async function gitIgnored(root: string, rels: string[]): Promise<Set<string>> {
  if (!rels.length || !(await gitAvailable())) return new Set();
  return new Promise((resolve) => {
    const child = execFile("git", ["-C", root, "check-ignore", "-z", "--stdin"], {
      timeout: 2_000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    }, (_error, stdout) => {
      // exit 1 = nothing ignored; 128 = not a repository
      resolve(new Set(String(stdout ?? "").split("\0").filter(Boolean)));
    });
    child.stdin?.on("error", () => { /* git exited early */ });
    child.stdin?.end(rels.join("\0") + "\0");
  });
}

export async function listFolder(root: string, rel: string): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
  const target = resolveInRoot(root, rel);
  if (!target.exists) throw new IdePathError(404, "no such folder");
  if (!statSync(target.abs).isDirectory()) throw new IdePathError(400, "not a folder");
  const raw = readdirSync(target.abs, { withFileTypes: true });
  const entries: TreeEntry[] = [];
  for (const entry of raw) {
    if (HIDDEN.has(entry.name)) continue;
    const kind = entryKind(entry, `${target.abs}/${entry.name}`);
    if (!kind) continue;
    const path = target.rel ? `${target.rel}/${entry.name}` : entry.name;
    entries.push({ name: entry.name, path, kind, ...(kind === "dir" && HEAVY_FOLDERS.has(entry.name) ? { ignored: true } : {}) });
  }
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) : a.kind === "dir" ? -1 : 1));
  const truncated = entries.length > MAX_ENTRIES_PER_FOLDER;
  if (truncated) entries.length = MAX_ENTRIES_PER_FOLDER;
  const ignored = await gitIgnored(root, entries.filter((entry) => !entry.ignored).map((entry) => entry.kind === "dir" ? `${entry.path}/` : entry.path));
  for (const entry of entries) {
    if (ignored.has(entry.path) || ignored.has(`${entry.path}/`)) entry.ignored = true;
  }
  return { entries, truncated };
}

export type ReadResult =
  | { path: string; kind: "text"; content: string; etag: string; size: number }
  | { path: string; kind: "image"; version: string; size: number }
  | { path: string; kind: "binary" | "tooLarge"; size: number };

function imageType(rel: string): string | null {
  return IMAGE_TYPES[extname(rel).toLowerCase()] ?? null;
}

export function readText(root: string, rel: string): ReadResult {
  const target = resolveInRoot(root, rel);
  if (!target.exists) throw new IdePathError(404, "no such file");
  const stat = statSync(target.abs);
  if (!stat.isFile()) throw new IdePathError(400, "not a file");
  if (imageType(target.rel) && stat.size <= MAX_IMAGE_BYTES) {
    return { path: target.rel, kind: "image", version: `${Math.floor(stat.mtimeMs)}-${stat.size}`, size: stat.size };
  }
  if (stat.size > MAX_READ_BYTES) return { path: target.rel, kind: "tooLarge", size: stat.size };
  const content = readFileSync(target.abs);
  if (looksBinary(content)) return { path: target.rel, kind: "binary", size: stat.size };
  return { path: target.rel, kind: "text", content: content.toString("utf8"), etag: etagOf(content, stat.mtimeMs), size: stat.size };
}

/** The bytes of a picture for the editor's preview; refuses anything else. */
export function readImage(root: string, rel: string): { type: string; content: Buffer } {
  const target = resolveInRoot(root, rel);
  const type = imageType(target.rel);
  if (!type) throw new IdePathError(400, "not an image the editor can show");
  if (!target.exists) throw new IdePathError(404, "no such file");
  const stat = statSync(target.abs);
  if (!stat.isFile()) throw new IdePathError(400, "not a file");
  if (stat.size > MAX_IMAGE_BYTES) throw new IdePathError(400, "image is too large to preview");
  return { type, content: readFileSync(target.abs) };
}

function currentText(abs: string): { etag: string; content: string } | null {
  try {
    const content = readFileSync(abs);
    return { etag: etagOf(content, statSync(abs).mtimeMs), content: looksBinary(content) ? "" : content.toString("utf8") };
  } catch {
    return null;
  }
}

/** Save text. `etag` is the version the editor read; null means "create,
 * and fail if it already exists". A mismatch throws IdeFileConflict with
 * what is on disk now. */
export function writeText(root: string, rel: string, content: string, etag: string | null): { path: string; etag: string; size: number } {
  if (Buffer.byteLength(content) > MAX_READ_BYTES) throw new IdePathError(400, "file is too large to save from the editor");
  const target = resolveInRoot(root, rel, { write: true });
  if (!target.rel) throw new IdePathError(400, "choose a file name");
  let mode: number | undefined;
  if (target.exists) {
    const stat = statSync(target.abs);
    if (!stat.isFile()) throw new IdePathError(400, "not a file");
    const current = currentText(target.abs);
    if (etag === null || !current || current.etag !== etag) throw new IdeFileConflict(current);
    mode = stat.mode & 0o777;
  } else if (etag !== null) {
    // It was deleted since it was opened: saving recreates it, which is
    // what an editor does, but only when the parent folder still exists.
    if (!existsSync(dirname(target.abs))) throw new IdeFileConflict(null);
  }
  writeFileAtomic(target.abs, content, mode === undefined ? {} : { mode });
  const written = readFileSync(target.abs);
  return { path: target.rel, etag: etagOf(written, statSync(target.abs).mtimeMs), size: written.length };
}

export function makeFolder(root: string, rel: string): { path: string } {
  const target = resolveInRoot(root, rel, { write: true });
  if (!target.rel) throw new IdePathError(400, "choose a folder name");
  if (target.exists) throw new IdePathError(400, "that name is already taken");
  mkdirSync(target.abs, { recursive: true });
  return { path: target.rel };
}

export function renamePath(root: string, fromRel: string, toRel: string): { from: string; to: string } {
  const from = resolveInRoot(root, fromRel, { write: true });
  const to = resolveInRoot(root, toRel, { write: true });
  if (!from.rel || !to.rel) throw new IdePathError(400, "the workspace folder itself cannot be renamed here");
  if (!from.exists) throw new IdePathError(404, "no such file or folder");
  if (to.exists) throw new IdePathError(400, "that name is already taken");
  if (!existsSync(dirname(to.abs))) throw new IdePathError(404, "the destination folder does not exist");
  renameSync(from.abs, to.abs);
  return { from: from.rel, to: to.rel };
}
