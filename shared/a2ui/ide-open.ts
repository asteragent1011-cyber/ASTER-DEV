// `ide.open`: ASTER's one client-side function beyond the Basic Catalog. A
// Button whose action calls it opens a workspace file at a line in the ASTER
// IDE; nothing is sent to the server or the bot. The validator checks the
// literal args with this, and the renderer checks the resolved ones again
// before opening anything (the server's path jail checks a third time).

export const IDE_OPEN = "ide.open";

export interface IdeOpenTarget {
  /** workspace-relative, forward slashes */
  path: string;
  /** 1-based */
  line?: number;
}

const MAX_PATH_CHARS = 1_024;

/** Why a path cannot be opened, or null when it can. */
export function ideOpenPathProblem(path: unknown): string | null {
  if (typeof path !== "string" || !path.trim()) return "path must be a non-empty string.";
  if (path.length > MAX_PATH_CHARS) return `path must be at most ${MAX_PATH_CHARS} characters.`;
  const slashed = path.trim().replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[a-z]:/i.test(slashed) || slashed.startsWith("~")) {
    return "path must be relative to the workspace folder, like src/app.ts.";
  }
  if (slashed.split("/").includes("..")) return "path must stay inside the workspace folder (no ..).";
  return null;
}

export function ideOpenLineProblem(line: unknown): string | null {
  return Number.isInteger(line) && (line as number) >= 1 ? null : "line must be a whole number from 1.";
}

/** The file and line to open, or null when the args are not usable. */
export function ideOpenTarget(path: unknown, line: unknown): IdeOpenTarget | null {
  if (ideOpenPathProblem(path)) return null;
  if (line !== undefined && line !== null && ideOpenLineProblem(line)) return null;
  const clean = (path as string).trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/{2,}/g, "/");
  if (!clean || clean === ".") return null;
  return typeof line === "number" ? { path: clean, line } : { path: clean };
}
