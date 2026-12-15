// A file change an agent asks to make, and what the file would become. The
// server takes it from the engine's approval request (server/ide/
// file-edits.ts); the IDE applies it to the current text for a preview.

export interface TextReplacement {
  oldText: string;
  newText: string;
  /** Replace every occurrence, not the only one. */
  all?: boolean;
  /** 1-based line where oldText starts once the replacements before it are
   * made: set for patch hunks, whose text may occur more than once. */
  line?: number;
}

export type FileChange =
  | { kind: "write"; content: string }
  | { kind: "edit"; edits: TextReplacement[] }
  | { kind: "delete" }
  /** The engine changes this file in a way a preview cannot show. */
  | { kind: "unknown" };

export interface ProposedFileEdit {
  /** Absolute from the engine; relative to the workspace once served. */
  path: string;
  change: FileChange;
}

const lf = (text: string) => text.replaceAll("\r\n", "\n");

/** Offset of a 1-based line, or -1 past the end. */
function lineOffset(text: string, line: number): number {
  let offset = 0;
  for (let at = 1; at < line; at += 1) {
    const next = text.indexOf("\n", offset);
    if (next === -1) return -1;
    offset = next + 1;
  }
  return offset;
}

function replace(text: string, edit: TextReplacement): string | null {
  const oldText = lf(edit.oldText);
  const newText = lf(edit.newText);
  if (edit.line !== undefined) {
    const at = lineOffset(text, Math.max(1, edit.line));
    if (at !== -1 && text.startsWith(oldText, at)) return text.slice(0, at) + newText + text.slice(at + oldText.length);
  }
  // an empty oldText is how an edit creates a file
  if (oldText === "") return text === "" ? newText : null;
  if (edit.all) return text.includes(oldText) ? text.split(oldText).join(newText) : null;
  const at = text.indexOf(oldText);
  if (at === -1 || text.indexOf(oldText, at + 1) !== -1) return null;
  return text.slice(0, at) + newText + text.slice(at + oldText.length);
}

/** The file before and after the change, both with LF line ends. Null when
 * the change does not fit the current text: better no preview than a wrong
 * one. `current` is null for a file that does not exist. */
export function applyFileChange(current: string | null, change: FileChange): { before: string; after: string } | null {
  const before = lf(current ?? "");
  switch (change.kind) {
    case "write": return { before, after: lf(change.content) };
    case "delete": return { before, after: "" };
    case "unknown": return null;
    case "edit": {
      let after: string | null = before;
      for (const edit of change.edits) {
        after = replace(after, edit);
        if (after === null) return null;
      }
      return { before, after };
    }
  }
}
