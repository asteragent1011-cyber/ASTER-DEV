// Project-wide search and the Quick Open file list. ripgrep does the work
// when it can be found (the packaged app's copy, @vscode/ripgrep in a
// source checkout, then one on PATH); a small Node walker keeps both working without it.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { looksBinary } from "./fs.ts";
import { IdePathError } from "./safe-path.ts";

export const MAX_MATCHES = 2_000;
export const MAX_FILES = 50_000;
const SEARCH_TIMEOUT_MS = 5_000;
const MAX_LINE_CHARS = 400;
/** Folders neither search nor Quick Open walks into. */
export const SKIP_DIRS = new Set([".git", "node_modules", "dist", "release", "release-next", ".next", "build", "target", ".venv", "__pycache__"]);

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  length: number;
  text: string;
}

export interface SearchQuery {
  query: string;
  regex?: boolean;
  caseSensitive?: boolean;
  /** one glob such as `src/**` or `*.ts` */
  include?: string;
}

let rgCache: Promise<string | null> | null = null;

/** The ripgrep binary to use, or null for the Node fallback. */
export function ripgrepPath(): Promise<string | null> {
  rgCache ??= (async () => {
    const fromEnv = process.env.ASTER_RG_PATH;
    if (fromEnv && existsSync(fromEnv)) return fromEnv;
    // the packaged app: scripts/prepare-ide-natives.mjs stages it here
    const resources = process.env.ASTER_RESOURCES_PATH;
    const staged = resources ? join(resources, "ide-native", process.platform === "win32" ? "rg.exe" : "rg") : null;
    if (staged && existsSync(staged)) return staged;
    try {
      const mod = await import("@vscode/ripgrep") as { rgPath?: string };
      if (mod.rgPath && existsSync(mod.rgPath)) return mod.rgPath;
    } catch { /* not installed for this platform */ }
    return await new Promise<string | null>((resolve) => {
      const probe = spawn("rg", ["--version"], { stdio: "ignore" });
      probe.on("error", () => resolve(null));
      probe.on("exit", (code) => resolve(code === 0 ? "rg" : null));
    });
  })();
  return rgCache;
}

/** Test seam: forget the cached binary choice. */
export function resetRipgrepCache(value?: string | null): void {
  rgCache = value === undefined ? null : Promise.resolve(value);
}

function clip(text: string): string {
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text;
}

function toPosix(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function runRg(rg: string, root: string, args: string[], onLine: (line: string) => boolean, signal?: AbortSignal): Promise<{ timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(rg, args, { cwd: root, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let buffer = "";
    let stopped = false;
    let timedOut = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      child.kill();
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, SEARCH_TIMEOUT_MS);
    signal?.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stopped) return;
      buffer += chunk;
      let at: number;
      while ((at = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (line && !onLine(line)) { stop(); return; }
      }
    });
    child.on("error", (error) => { clearTimeout(timer); reject(error); });
    child.on("close", () => {
      clearTimeout(timer);
      if (!stopped && buffer) onLine(buffer);
      resolve({ timedOut });
    });
  });
}

function compile(query: SearchQuery): RegExp {
  try {
    const source = query.regex ? query.query : query.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(source, query.caseSensitive ? "g" : "gi");
  } catch {
    throw new IdePathError(400, "that is not a valid regular expression");
  }
}

function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") { out += ".*"; i++; if (glob[i + 1] === "/") i++; }
      else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  // a bare `*.ts` matches at any depth, like ripgrep's --glob
  return new RegExp(glob.includes("/") ? `^${out}$` : `(^|/)${out}$`);
}

/** Every file under root, skipping SKIP_DIRS and dot-folders' contents
 * except the ones people edit (.github, .vscode, .aster…). */
function* walk(root: string, rel = ""): Generator<string> {
  let entries;
  try {
    entries = readdirSync(rel ? join(root, rel) : root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* walk(root, path);
    else if (entry.isFile()) yield path;
  }
}

export async function listFiles(root: string, signal?: AbortSignal): Promise<{ files: string[]; truncated: boolean }> {
  const rg = await ripgrepPath();
  const files: string[] = [];
  if (rg) {
    try {
      await runRg(rg, root, ["--files", "--hidden", "--glob", "!.git", ...[...SKIP_DIRS].flatMap((dir) => ["--glob", `!**/${dir}/**`])], (line) => {
        files.push(toPosix(line));
        return files.length < MAX_FILES;
      }, signal);
      files.sort();
      return { files, truncated: files.length >= MAX_FILES };
    } catch { files.length = 0; }
  }
  for (const file of walk(root)) {
    files.push(file);
    if (files.length >= MAX_FILES) break;
  }
  files.sort();
  return { files, truncated: files.length >= MAX_FILES };
}

export async function searchText(root: string, query: SearchQuery, signal?: AbortSignal): Promise<{ matches: SearchMatch[]; truncated: boolean; engine: "ripgrep" | "node" }> {
  if (!query.query) return { matches: [], truncated: false, engine: "node" };
  const pattern = compile(query);
  const include = query.include?.trim();
  const rg = await ripgrepPath();
  const matches: SearchMatch[] = [];
  if (rg) {
    const args = [
      "--json", "--hidden", "--max-filesize", "2M", "--max-count", "200",
      "--glob", "!.git", ...[...SKIP_DIRS].flatMap((dir) => ["--glob", `!**/${dir}/**`]),
      query.caseSensitive ? "--case-sensitive" : "--ignore-case",
      ...(query.regex ? [] : ["--fixed-strings"]),
      ...(include ? ["--glob", include] : []),
      "-e", query.query, "--", ".",
    ];
    try {
      const { timedOut } = await runRg(rg, root, args, (line) => {
        let event: { type?: string; data?: { path?: { text?: string }; lines?: { text?: string }; line_number?: number; submatches?: Array<{ start: number; end: number }> } };
        try { event = JSON.parse(line); } catch { return true; }
        if (event.type !== "match" || !event.data?.path?.text) return true;
        const text = (event.data.lines?.text ?? "").replace(/\r?\n$/, "");
        for (const sub of event.data.submatches ?? []) {
          // ripgrep reports byte offsets; columns are characters.
          const column = Buffer.from(text).subarray(0, sub.start).toString("utf8").length;
          const length = Buffer.from(text).subarray(sub.start, sub.end).toString("utf8").length;
          matches.push({ path: toPosix(event.data.path.text), line: event.data.line_number ?? 0, column: column + 1, length, text: clip(text) });
          if (matches.length >= MAX_MATCHES) return false;
        }
        return true;
      }, signal);
      return { matches, truncated: matches.length >= MAX_MATCHES || timedOut, engine: "ripgrep" };
    } catch {
      matches.length = 0;
    }
  }
  const includeRe = include ? globToRegExp(include) : null;
  const deadline = Date.now() + SEARCH_TIMEOUT_MS;
  for (const file of walk(root)) {
    if (signal?.aborted || Date.now() > deadline) return { matches, truncated: true, engine: "node" };
    if (includeRe && !includeRe.test(file)) continue;
    let content: Buffer;
    try {
      if (statSync(join(root, file)).size > 2 * 1024 * 1024) continue;
      content = readFileSync(join(root, file));
    } catch { continue; }
    if (looksBinary(content)) continue;
    const lines = content.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      pattern.lastIndex = 0;
      let found: RegExpExecArray | null;
      while ((found = pattern.exec(lines[i]!))) {
        matches.push({ path: file, line: i + 1, column: found.index + 1, length: found[0].length, text: clip(lines[i]!) });
        if (matches.length >= MAX_MATCHES) return { matches, truncated: true, engine: "node" };
        if (found[0].length === 0) pattern.lastIndex++;
      }
    }
  }
  return { matches, truncated: false, engine: "node" };
}
