// Pure helpers for the ASTER IDE workbench: Quick Open ranking, editor
// context capture, git badges, and terminal text. Kept free of React,
// Monaco and xterm so they are unit-tested in Node.
import { EDITOR_CONTEXT_LIMITS, clipHead, clipTail, plainTerminalText, type EditorContext } from "../../../shared/ide/editor-context";
import type { GitFileStatus } from "./api";
import { hostPlatform } from "@/lib/host-platform";

/** Rule files the IDE points every bot at when present (MemoryPanel). */
/** True in the IDE's own window (electron openIdeWindow loads `?ide=1`):
 * the page shows the workbench alone, without the app's rail and chat list. */
export function isIdeWindow(search: string = typeof location === "undefined" ? "" : location.search): boolean {
  return new URLSearchParams(search).get("ide") === "1";
}

/** A shortcut as this OS writes it: "⌘P" / "⇧⌘F" on macOS, "Ctrl+P" /
 * "Ctrl+Shift+F" on Windows and Linux. */
export function shortcutLabel(key: string, { shift = false } = {}, platform: string = hostPlatform()): string {
  if (platform === "darwin") return `${shift ? "⇧" : ""}⌘${key}`;
  return `Ctrl+${shift ? "Shift+" : ""}${key}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const PROJECT_MEMORY_FILES = ["AGENTS.md", "CLAUDE.md", ".aster/MEMORY.md"] as const;

/** Subsequence match score for Quick Open: contiguous runs, word starts
 * and the file name count most. Null when the query does not match. */
export function fuzzyScore(query: string, path: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return 0;
  const p = path.toLowerCase();
  const nameStart = p.lastIndexOf("/") + 1;
  let score = 0;
  let at = 0;
  let previous = -2;
  for (const ch of q) {
    const found = p.indexOf(ch, at);
    if (found === -1) return null;
    score += 1;
    if (found === previous + 1) score += 4;
    if (found === 0 || "/._-".includes(p[found - 1]!)) score += 3;
    if (found >= nameStart) score += 2;
    previous = found;
    at = found + 1;
  }
  // shorter paths win ties
  return score * 100 - p.length;
}

export function rankFiles(query: string, files: readonly string[], limit = 50): string[] {
  if (!query.trim()) return files.slice(0, limit);
  const scored: Array<[number, string]> = [];
  for (const file of files) {
    const score = fuzzyScore(query, file);
    if (score !== null) scored.push([score, file]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].localeCompare(b[1]));
  return scored.slice(0, limit).map(([, file]) => file);
}

export interface EditorSnapshot {
  root: string;
  name: string;
  activeFile?: string;
  cursor?: { line: number; column: number };
  openTabs: string[];
  memoryFiles?: string[];
  selection?: { path: string; startLine: number; endLine: number; text: string; language?: string };
  terminal?: string;
}

/** What one send carries, clipped to the server's limits so a huge
 * selection is trimmed here rather than refused there. */
export function captureEditorContext(snapshot: EditorSnapshot): EditorContext {
  const context: EditorContext = { root: snapshot.root, name: snapshot.name };
  if (snapshot.activeFile) context.activeFile = snapshot.activeFile;
  if (snapshot.cursor) context.cursor = snapshot.cursor;
  const tabs = snapshot.openTabs.filter(Boolean).slice(0, EDITOR_CONTEXT_LIMITS.openTabs);
  if (tabs.length) context.openTabs = tabs;
  if (snapshot.memoryFiles?.length) context.memoryFiles = snapshot.memoryFiles.slice(0, 10);
  if (snapshot.selection && snapshot.selection.text.trim()) {
    const { path, startLine, endLine, language } = snapshot.selection;
    context.selection = { path, startLine, endLine, text: clipHead(snapshot.selection.text, EDITOR_CONTEXT_LIMITS.selectionChars) };
    // the server accepts a plain language id only
    if (language && /^[\w+#.-]{1,40}$/.test(language)) context.selection.language = language;
  }
  if (snapshot.terminal?.trim()) context.terminal = clipTail(plainTerminalText(snapshot.terminal).trim(), EDITOR_CONTEXT_LIMITS.terminalChars);
  return context;
}

/** One letter and a colour class per changed file, like VS Code's. */
export function gitBadge(status: GitFileStatus): { letter: string; tone: "modified" | "added" | "deleted" | "untracked" | "renamed" | "conflict" } {
  const { index, worktree } = status;
  if (index === "U" || worktree === "U" || (index === "A" && worktree === "A") || (index === "D" && worktree === "D")) return { letter: "!", tone: "conflict" };
  if (index === "?" && worktree === "?") return { letter: "U", tone: "untracked" };
  if (index === "R") return { letter: "R", tone: "renamed" };
  if (index === "D" || worktree === "D") return { letter: "D", tone: "deleted" };
  if (index === "A") return { letter: "A", tone: "added" };
  return { letter: "M", tone: "modified" };
}

/** Badges for files, plus a dot for every folder that contains a change. */
export function gitDecorations(files: readonly GitFileStatus[]): Map<string, ReturnType<typeof gitBadge> | "folder"> {
  const out = new Map<string, ReturnType<typeof gitBadge> | "folder">();
  for (const file of files) {
    out.set(file.path, gitBadge(file));
    const parts = file.path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!out.has(folder)) out.set(folder, "folder");
    }
  }
  return out;
}

/** The last `lines` non-empty lines of terminal text — where an error is. */
export function terminalTail(text: string, lines = 60): string {
  const all = plainTerminalText(text).split("\n");
  while (all.length && !all[all.length - 1]!.trim()) all.pop();
  return all.slice(-lines).join("\n");
}

/** `http://localhost:5173` and friends printed by a dev server. */
export function localServerUrls(text: string): string[] {
  const found = new Set<string>();
  for (const match of plainTerminalText(text).matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{2,5}(?:\/[^\s'"]*)?/g)) found.add(match[0]);
  return [...found];
}

/** Monaco language id for a path, from Monaco's own registry. */
export function languageForPath(path: string, languages: ReadonlyArray<{ id: string; extensions?: string[]; filenames?: string[] }>): string {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  for (const language of languages) {
    if (language.filenames?.some((candidate) => candidate.toLowerCase() === name)) return language.id;
  }
  let best: { id: string; length: number } | null = null;
  for (const language of languages) {
    for (const ext of language.extensions ?? []) {
      const e = ext.toLowerCase();
      if (name.endsWith(e) && (!best || e.length > best.length)) best = { id: language.id, length: e.length };
    }
  }
  return best?.id ?? "plaintext";
}

// Workspace-relative paths always use "/", but a workspace root on Windows
// is "C:\\Users\\…": split on either separator.
function lastSeparator(path: string): number {
  return Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
}

export function parentOf(path: string): string {
  const at = lastSeparator(path);
  return at === -1 ? "" : path.slice(0, at);
}

export function baseName(path: string): string {
  return path.slice(lastSeparator(path) + 1) || path;
}

// ── responsive panes ────────────────────────────────────────────────
// The workbench row: activity bar | side panel | editor | assistant, with
// 4px separators. The editor never gets narrower than EDITOR_MIN_WIDTH: as the
// window narrows the assistant shrinks first, then the side panel, then the
// side panel folds away (an activity icon still opens it over the editor),
// and last the assistant floats over the editor instead of squeezing it.
export const ACTIVITY_BAR_WIDTH = 48;
export const PANE_SEPARATOR_WIDTH = 4;
export const EDITOR_MIN_WIDTH = 280;
export const SIDE_MIN_WIDTH = 200;
export const ASSISTANT_MIN_WIDTH = 320;

export interface PaneFitInput {
  /** The row's width in CSS px. */
  width: number;
  side: number;
  ai: number;
  sideOpen: boolean;
  aiOpen: boolean;
}

export interface PaneFit {
  side: "dock" | "folded" | "closed";
  ai: "dock" | "overlay" | "closed";
  sideWidth: number;
  aiWidth: number;
}

export function fitPanes({ width, side, ai, sideOpen, aiOpen }: PaneFitInput): PaneFit {
  const room = Math.max(0, width - ACTIVITY_BAR_WIDTH);
  const slot = (w: number) => w + PANE_SEPARATOR_WIDTH;
  let showSide = sideOpen;
  let sideWidth = side;
  let aiWidth = ai;
  const fits = () => (showSide ? slot(sideWidth) : 0) + (aiOpen ? slot(aiWidth) : 0) + EDITOR_MIN_WIDTH <= room;

  if (!fits() && aiOpen) aiWidth = Math.max(ASSISTANT_MIN_WIDTH, room - EDITOR_MIN_WIDTH - (showSide ? slot(sideWidth) : 0) - PANE_SEPARATOR_WIDTH);
  if (!fits() && showSide) sideWidth = Math.max(SIDE_MIN_WIDTH, room - EDITOR_MIN_WIDTH - (aiOpen ? slot(aiWidth) : 0) - PANE_SEPARATOR_WIDTH);
  if (!fits() && showSide) {
    showSide = false;
    sideWidth = side;
    // The side panel's room goes back to the assistant, up to its own width.
    if (aiOpen) aiWidth = Math.min(ai, Math.max(ASSISTANT_MIN_WIDTH, room - EDITOR_MIN_WIDTH - PANE_SEPARATOR_WIDTH));
  }
  const aiMode: PaneFit["ai"] = !aiOpen ? "closed" : fits() ? "dock" : "overlay";
  if (aiMode === "overlay") aiWidth = Math.min(ai, room);
  return {
    side: !sideOpen ? "closed" : showSide ? "dock" : "folded",
    ai: aiMode,
    sideWidth: Math.min(sideWidth, room),
    aiWidth,
  };
}

// ── which blobs code ─────────────────────────────────────────────────
// The IDE's "who works on this project" list puts coding blobs first. A blob
// counts as one when its title, description or soul is about software, or
// when it already worked in the IDE (a task titled "IDE · <folder>",
// server/routes/ide.ts). Words are matched whole, so "test" does not match
// "contest" and "api" does not match "capital".
const CODING_WORDS = [
  "code", "coder", "coding", "coded", "codebase", "program", "programmer", "programming", "developer", "development", "dev",
  "devops", "software", "engineer", "engineering", "debug", "debugging", "refactor", "frontend", "front-end", "backend",
  "back-end", "full-stack", "fullstack", "web app", "api", "apis", "sdk", "cli", "git", "github", "pull request", "repo",
  "repository", "typescript", "javascript", "python", "rust", "golang", "java", "kotlin", "swift", "react", "node.js",
  "nodejs", "sql", "database", "algorithm", "algorithms", "data structures", "dsa", "leetcode", "system design",
  "architecture", "unit test", "unit tests", "tests", "testing", "qa", "bug", "bugs", "compiler", "script", "scripts",
];
const CODING_PATTERN = new RegExp(`(?<![a-z0-9])(?:${CODING_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![a-z0-9])`, "gi");

function codingHits(text: string | undefined, limit = 4000): number {
  if (!text) return 0;
  return text.slice(0, limit).match(CODING_PATTERN)?.length ?? 0;
}

export interface CodingBlobInput {
  name: string;
  title?: string;
  description?: string;
  soul?: string;
  tasks?: ReadonlyArray<{ title?: string }>;
}

/** 0 = nothing says it codes; higher = more clearly a coding blob. */
export function codingAffinity(bot: CodingBlobInput): number {
  const usedInIde = (bot.tasks ?? []).some((task) => task.title?.startsWith("IDE · ")) ? 3 : 0;
  return usedInIde + 3 * codingHits(bot.title) + 2 * codingHits(bot.description) + Math.min(3, codingHits(bot.soul));
}

/** Coding blobs (best first) and the rest (in their own order). */
export function splitCodingBlobs<T extends CodingBlobInput>(bots: readonly T[]): { coding: T[]; other: T[] } {
  const scored = bots.map((bot, index) => ({ bot, index, score: codingAffinity(bot) }));
  return {
    coding: scored.filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).map((entry) => entry.bot),
    other: scored.filter((entry) => entry.score === 0).map((entry) => entry.bot),
  };
}
