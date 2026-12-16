// A diff tab: an earlier version of a file on the left (git HEAD, a
// checkpoint, or the copy on disk) and the file being edited on the right.
// The right side is the same model the file's own tab edits, so a merge made
// here is made there too.
import { useEffect, useRef } from "react";
import type * as Monaco from "monaco-editor";

export function DiffEditorTab({ monaco, original, modified, theme, left, right, editable = false, onSave }: {
  monaco: typeof Monaco;
  original: Monaco.editor.ITextModel;
  modified: Monaco.editor.ITextModel;
  theme: string;
  left: string;
  right: string;
  /** Merging a conflict: the right side can be edited and saved. */
  editable?: boolean;
  onSave?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const save = useRef(onSave);
  useEffect(() => { save.current = onSave; }, [onSave]);

  useEffect(() => {
    if (!host.current) return;
    const diff = monaco.editor.createDiffEditor(host.current, {
      automaticLayout: true,
      readOnly: !editable,
      originalEditable: false,
      renderSideBySide: true,
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    });
    diff.setModel({ original, modified });
    diff.getModifiedEditor().addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save.current?.());
    return () => {
      diff.setModel(null);
      diff.dispose();
    };
  }, [monaco, original, modified, editable]);

  useEffect(() => { monaco.editor.setTheme(theme); }, [monaco, theme]);

  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="flex h-6 shrink-0 border-b border-hairline/40 text-[11.5px] text-ink-tertiary">
        <span className="min-w-0 flex-1 truncate px-3 leading-6">{left}</span>
        <span className="min-w-0 flex-1 truncate border-l border-hairline/40 px-3 leading-6">{right}{editable ? " (editable)" : ""}</span>
      </div>
      <div ref={host} className="min-h-0 flex-1" data-testid="ide-diff" />
    </div>
  );
}
