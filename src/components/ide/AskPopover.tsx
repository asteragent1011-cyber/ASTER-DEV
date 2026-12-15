// A one-line prompt for "Ask ASTER" on a selection and "Send to ASTER"
// from the terminal. The editor context it carries is shown above the box.
import { useState } from "react";
import { Code2, Send, TerminalSquare, X } from "lucide-react";

export interface AskRequest {
  kind: "selection" | "terminal";
  /** what the chip says: `src/a.ts:10-20` or the first terminal line */
  label: string;
  defaultText: string;
  targetName: string;
}

export function AskPopover({ request, onSubmit, onClose }: { request: AskRequest; onSubmit: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(request.defaultText);
  const submit = () => {
    if (!text.trim()) return;
    onSubmit(text.trim());
  };
  return (
    <div className="absolute inset-x-0 top-2 z-30 flex justify-center px-4" role="dialog" aria-label={`Ask ${request.targetName}`}>
      <div className="w-[520px] max-w-full rounded-lg border border-hairline bg-card p-2 shadow-2xl">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-ink-secondary">
          {request.kind === "terminal" ? <TerminalSquare size={12} /> : <Code2 size={12} />}
          <span className="min-w-0 flex-1 truncate font-mono">{request.label}</span>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded p-0.5 hover:bg-raised"><X size={12} /></button>
        </div>
        <div className="flex items-end gap-1.5">
          <textarea
            autoFocus
            rows={2}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
              if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submit(); }
            }}
            placeholder={`Ask ${request.targetName} about this…`}
            className="min-w-0 flex-1 resize-none rounded border border-hairline bg-app px-2 py-1.5 text-[13px] text-ink outline-none focus:border-accent/60"
          />
          <button type="button" onClick={submit} aria-label={`Send to ${request.targetName}`} className="rounded bg-accent p-2 text-accent-ink disabled:opacity-40" disabled={!text.trim()}>
            <Send size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
