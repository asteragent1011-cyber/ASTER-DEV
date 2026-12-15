// The file changes inside an engine's approval request. Each engine says
// them its own way; what comes out is shared/ide/file-edits.ts. A named
// file whose change is not understood is kept as "unknown", so a preview
// never looks complete when it is not.
import { isAbsolute, join } from "node:path";

import type { FileChange, ProposedFileEdit, TextReplacement } from "../../shared/ide/file-edits.ts";
import { relInRoot } from "./safe-path.ts";

const MAX_FILES = 20;
const MAX_CHARS = 2_000_000;
const MAX_OPEN = 200;

type Fields = Record<string, unknown>;

const fieldsOf = (value: unknown): Fields => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function sizeOf(change: FileChange): number {
  if (change.kind === "write") return change.content.length;
  if (change.kind !== "edit") return 0;
  return change.edits.reduce((total, edit) => total + edit.oldText.length + edit.newText.length, 0);
}

/** Absolute paths only, and nothing too big to hold or to look at. */
function bounded(edits: Array<ProposedFileEdit | null>, cwd: string | undefined): ProposedFileEdit[] | undefined {
  const found = edits.flatMap((edit) => {
    if (!edit) return [];
    const path = isAbsolute(edit.path) ? edit.path : cwd ? join(cwd, edit.path) : null;
    return path ? [{ ...edit, path }] : [];
  });
  if (!found.length || found.length > MAX_FILES) return undefined;
  return found.reduce((total, edit) => total + sizeOf(edit.change), 0) > MAX_CHARS ? undefined : found;
}

function replacement(value: unknown): TextReplacement | null {
  const { old_string: oldText, new_string: newText, replace_all: all } = fieldsOf(value);
  return typeof oldText === "string" && typeof newText === "string" ? { oldText, newText, ...(all === true ? { all } : {}) } : null;
}

/** Claude's Write, Edit and MultiEdit tools. */
export function claudeFileEdits(tool: string, input: unknown, cwd?: string): ProposedFileEdit[] | undefined {
  const fields = fieldsOf(input);
  const path = fields.file_path;
  if (typeof path !== "string" || !path) return undefined;
  if (tool === "Write") {
    return typeof fields.content === "string" ? bounded([{ path, change: { kind: "write", content: fields.content } }], cwd) : undefined;
  }
  if (tool !== "Edit" && tool !== "MultiEdit") return undefined;
  const edits = (tool === "Edit" ? [fields] : listOf(fields.edits)).map(replacement);
  if (!edits.length || edits.includes(null)) return undefined;
  return bounded([{ path, change: { kind: "edit", edits: edits.filter((edit) => edit !== null) } }], cwd);
}

/** The diff blocks an ACP agent attaches to its tool call. */
export function acpFileEdits(content: unknown, cwd?: string): ProposedFileEdit[] | undefined {
  return bounded(listOf(content).map((item) => {
    const { type, path, oldText, newText } = fieldsOf(item);
    if (type !== "diff" || typeof path !== "string" || !path || typeof newText !== "string") return null;
    return { path, change: typeof oldText === "string" && oldText !== "" ? { kind: "edit", edits: [{ oldText, newText }] } : { kind: "write", content: newText } };
  }), cwd);
}

/** A unified diff's hunks as replacements. Each hunk is read by the line
 * counts in its header, so text after the last one is ignored. */
export function patchReplacements(diff: string): TextReplacement[] | null {
  const lines = diff.replaceAll("\r\n", "\n").split("\n");
  const edits: TextReplacement[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const header = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i] ?? "");
    if (!header) continue;
    let removed = Number(header[1] ?? 1);
    let added = Number(header[3] ?? 1);
    // a hunk that leaves nothing starts after the line its header names
    const line = Number(header[2]) + (added === 0 ? 1 : 0);
    let oldText = "";
    let newText = "";
    while (removed > 0 || added > 0) {
      const text = lines[i += 1];
      if (text === undefined) return null;
      const mark = text[0] ?? " ";
      const row = `${text.slice(1)}\n`;
      if (mark === " ") { oldText += row; newText += row; removed -= 1; added -= 1; }
      else if (mark === "-") { oldText += row; removed -= 1; }
      else if (mark === "+") { newText += row; added -= 1; }
      else return null;
      // "\ No newline at end of file" is about the line above it
      if (lines[i + 1]?.startsWith("\\")) {
        if (mark !== "+") oldText = oldText.slice(0, -1);
        if (mark !== "-") newText = newText.slice(0, -1);
        i += 1;
      }
    }
    edits.push({ oldText, newText, line });
  }
  return edits.length ? edits : null;
}

/** An update, which may also move the file: that has no preview. */
function patchChange(diff: unknown, movedTo: unknown): FileChange {
  const edits = typeof diff === "string" && !movedTo ? patchReplacements(diff) : null;
  return edits ? { kind: "edit", edits } : { kind: "unknown" };
}

/** Codex's file change item: the diff of an added file is its content. */
export function codexFileEdits(changes: unknown, cwd?: string): ProposedFileEdit[] | undefined {
  return bounded(listOf(changes).map((item) => {
    const { path, kind, diff } = fieldsOf(item);
    if (typeof path !== "string" || !path) return null;
    const type = typeof kind === "string" ? kind : fieldsOf(kind).type;
    if (type === "delete") return { path, change: { kind: "delete" } };
    const change = type === "add" && typeof diff === "string" ? { kind: "write" as const, content: diff } : patchChange(diff, fieldsOf(kind).move_path);
    return { path, change };
  }), cwd);
}

/** The same for older app-servers' applyPatchApproval request. */
export function codexPatchEdits(fileChanges: unknown, cwd?: string): ProposedFileEdit[] | undefined {
  return bounded(Object.entries(fieldsOf(fileChanges)).map(([path, value]) => {
    const { add, delete: removed, update } = fieldsOf(value);
    if (removed) return { path, change: { kind: "delete" } };
    const content = fieldsOf(add).content;
    const { unified_diff: diff, move_path: movedTo } = fieldsOf(update);
    return { path, change: typeof content === "string" ? { kind: "write" as const, content } : patchChange(diff, movedTo) };
  }), cwd);
}

/** The changes waiting for a person's answer. Kept in memory while the
 * approval is open and served to this computer's IDE only: the card, which
 * is stored and reaches phones, carries just a short summary. */
export class ProposedEdits {
  private readonly open = new Map<string, ProposedFileEdit[]>();

  set(threadId: string, requestId: string, edits: ProposedFileEdit[]): void {
    this.open.set(`${threadId}:${requestId}`, edits);
    const oldest = this.open.size > MAX_OPEN ? this.open.keys().next().value : undefined;
    if (oldest !== undefined) this.open.delete(oldest);
  }

  settle(threadId: string, requestId: string): void {
    this.open.delete(`${threadId}:${requestId}`);
  }

  settleThread(threadId: string): void {
    for (const key of this.open.keys()) if (key.startsWith(`${threadId}:`)) this.open.delete(key);
  }

  /** The request's changes to files inside `root`, and how many are not. */
  inside(root: string, threadId: string, requestId: string): { files: ProposedFileEdit[]; outside: number } {
    const edits = this.open.get(`${threadId}:${requestId}`) ?? [];
    const files = edits.flatMap((edit) => {
      const path = relInRoot(root, edit.path);
      return path ? [{ ...edit, path }] : [];
    });
    return { files, outside: edits.length - files.length };
  }
}
