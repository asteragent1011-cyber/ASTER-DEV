// Validates the `ide` field a send may carry and folds it into the message
// text (shared/ide/editor-context.ts). Limits are enforced here, not only by
// the client, so a large selection can never blow up a turn's prompt.
import { z } from "zod";

import {
  EDITOR_CONTEXT_LIMITS as L,
  appendEditorContext,
  clipHead,
  clipTail,
  plainTerminalText,
  type EditorContext,
} from "../../shared/ide/editor-context.ts";
import { redactSecretsInText } from "../../shared/redact.ts";

const relPath = z.string().min(1).max(L.pathChars).refine((path) => !path.includes("\0"));

export const editorContextSchema = z.object({
  root: z.string().min(1).max(4096),
  name: z.string().max(200).optional(),
  activeFile: relPath.optional(),
  cursor: z.object({ line: z.number().int().min(1), column: z.number().int().min(1) }).strict().optional(),
  openTabs: z.array(relPath).max(200).optional(),
  memoryFiles: z.array(relPath).max(10).optional(),
  selection: z.object({
    path: relPath,
    startLine: z.number().int().min(1),
    endLine: z.number().int().min(1),
    // Clipped below rather than refused: a big selection still helps.
    text: z.string().max(1_000_000),
    language: z.string().regex(/^[\w+#.-]{1,40}$/).optional(),
  }).strict().optional(),
  terminal: z.string().max(1_000_000).optional(),
}).strict();

export type EditorContextInput = z.infer<typeof editorContextSchema>;

/** The send's text with its editor context appended, or the text unchanged
 * when there is none. Throws a 400-shaped error for a malformed field. */
export function textWithEditorContext(text: string, raw: unknown): string {
  if (raw === undefined || raw === null) return text;
  const parsed = editorContextSchema.safeParse(raw);
  if (!parsed.success) throw Object.assign(new Error("ide context is malformed"), { status: 400 });
  const input = parsed.data;
  const context: EditorContext = { root: input.root };
  if (input.name) context.name = input.name;
  if (input.activeFile) context.activeFile = input.activeFile;
  if (input.cursor) context.cursor = input.cursor;
  if (input.openTabs?.length) context.openTabs = input.openTabs.slice(0, L.openTabs);
  if (input.memoryFiles?.length) context.memoryFiles = input.memoryFiles;
  if (input.selection && input.selection.text.trim()) {
    const startLine = Math.min(input.selection.startLine, input.selection.endLine);
    const endLine = Math.max(input.selection.startLine, input.selection.endLine);
    context.selection = {
      path: input.selection.path,
      startLine,
      endLine,
      text: clipHead(input.selection.text, L.selectionChars),
      ...(input.selection.language ? { language: input.selection.language } : {}),
    };
  }
  // Terminal output often prints tokens (env dumps, auth errors): redact
  // before it can reach a provider.
  const terminal = input.terminal ? clipTail(redactSecretsInText(plainTerminalText(input.terminal)).trim(), L.terminalChars) : "";
  if (terminal) context.terminal = terminal;
  return appendEditorContext(text, context);
}
