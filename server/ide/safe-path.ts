// The one place an IDE request's path becomes a real file path. Every
// /api/ide route that touches the disk goes through resolveInRoot, so a
// workspace is a jail: no `..`, no absolute or drive paths, no symlink that
// leads out, and no writes inside `.git`.
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep, win32 } from "node:path";

export class IdePathError extends Error {
  readonly status: 400 | 403 | 404;
  constructor(status: 400 | 403 | 404, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_REL_LENGTH = 4096;

/** Workspace-relative path as the client sees it: forward slashes, no
 * leading slash, "" for the root itself. Refuses anything that could name a
 * place outside the root before the disk is consulted. */
export function normalizeRel(rel: unknown, platform: NodeJS.Platform = process.platform): string {
  if (typeof rel !== "string") throw new IdePathError(400, "path must be a string");
  if (rel.length > MAX_REL_LENGTH) throw new IdePathError(400, "path is too long");
  if (rel.includes("\0")) throw new IdePathError(400, "path contains a NUL byte");
  if (isAbsolute(rel) || win32.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.startsWith("\\\\") || rel.startsWith("//")) {
    throw new IdePathError(400, "path must be relative to the workspace");
  }
  // Alternate data streams and drive-relative names on Windows.
  if (platform === "win32" && rel.includes(":")) throw new IdePathError(400, "path contains ':'");
  const parts: string[] = [];
  for (const segment of rel.split(/[\\/]+/)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") throw new IdePathError(400, "path must not contain '..'");
    parts.push(segment);
  }
  return parts.join("/");
}

/** True when `child` is `parent` or inside it (both already real paths). */
export function isInside(parent: string, child: string, platform: NodeJS.Platform = process.platform): boolean {
  const fold = platform === "darwin" || platform === "win32";
  const a = fold ? parent.toLowerCase() : parent;
  const b = fold ? child.toLowerCase() : child;
  if (a === b) return true;
  const rel = relative(a, b);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function real(path: string): string {
  return realpathSync.native(path);
}

/** The nearest existing ancestor's real path, plus the missing tail. */
function realOfMaybeMissing(path: string): string {
  let probe = path;
  const tail: string[] = [];
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) throw new IdePathError(404, "no such folder");
    tail.unshift(probe.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
    probe = parent;
  }
  return tail.length ? join(real(probe), ...tail) : real(probe);
}

/** An absolute path from elsewhere (an engine's request) as a path of this
 * workspace, or null when it is not a file inside it. */
export function relInRoot(root: string, abs: string): string | null {
  try {
    const rootReal = real(root);
    const target = realOfMaybeMissing(abs);
    return target !== rootReal && isInside(rootReal, target) ? normalizeRel(relative(rootReal, target)) : null;
  } catch {
    return null;
  }
}

export interface ResolvedPath {
  /** Absolute real path on disk (or where it will be created). */
  abs: string;
  /** Normalized workspace-relative path. */
  rel: string;
  exists: boolean;
}

/** Resolve a client path inside a workspace root. `write` also refuses the
 * `.git` folder, which belongs to git, not to the editor. */
export function resolveInRoot(root: string, rawRel: unknown, opts: { write?: boolean } = {}): ResolvedPath {
  const rel = normalizeRel(rawRel);
  if (opts.write && rel.split("/").some((segment) => segment.toLowerCase() === ".git")) {
    throw new IdePathError(403, "the .git folder is read-only here");
  }
  let rootReal: string;
  try {
    rootReal = real(root);
  } catch {
    throw new IdePathError(404, "the workspace folder no longer exists");
  }
  const joined = rel ? join(rootReal, ...rel.split("/")) : rootReal;
  const exists = existsSync(joined);
  // A dangling symlink reads as missing, but writing "creates" its target
  // wherever it points. Refuse it outright.
  if (!exists) {
    let dangling = false;
    try { dangling = lstatSync(joined).isSymbolicLink(); } catch { /* truly missing */ }
    if (dangling) throw new IdePathError(403, "path is a broken symbolic link");
  }
  const abs = exists ? real(joined) : realOfMaybeMissing(joined);
  if (!isInside(rootReal, abs)) throw new IdePathError(403, "path leads outside the workspace");
  return { abs, rel, exists };
}
