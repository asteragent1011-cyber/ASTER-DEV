// The small line under a message sent from the ASTER IDE, naming what the
// editor attached (file, selected lines, terminal output). The full block
// stays in the transcript for the model; the person sees this.
import { Code2, TerminalSquare } from "lucide-react";

import type { EditorContextSummary } from "../../../shared/ide/editor-context";

export function EditorContextChip({ context }: { context: EditorContextSummary }) {
  const file = context.selection ?? context.file;
  const parts = [
    file ? `${file}${context.lines ? `:${context.lines}` : ""}` : context.workspace,
  ];
  return (
    <div
      className="mb-1.5 flex max-w-full items-center gap-1.5 rounded-md bg-black/10 px-2 py-1 font-mono text-[11px] text-ink-secondary"
      title={`Editor context from ${context.workspace}`}
      data-testid="editor-context-chip"
    >
      <Code2 size={12} className="shrink-0" />
      <span className="truncate">{parts.join(" · ")}</span>
      {context.terminal && (
        <span className="flex shrink-0 items-center gap-1">
          <TerminalSquare size={12} />
          terminal
        </span>
      )}
    </div>
  );
}
