// The centre of the workbench: tabs, breadcrumbs, and one Monaco editor (or
// diff editor) whose model swaps per tab, keeping each tab's scroll and
// cursor. File state lives in the workbench; this only shows it.
import { memo, useEffect, useRef } from "react";
import type * as Monaco from "monaco-editor";
import { AlertTriangle, ChevronRight, Circle, FileWarning, GitCompare, Loader2, Sparkles, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { shortcutLabel } from "@/lib/ide/workbench";
import { ImagePreview } from "./ImagePreview";

export interface TabInfo {
  key: string;
  path: string;
  kind: "file" | "diff";
  /** shown after the file name on a diff tab */
  label?: string;
  status: "loading" | "ready" | "image" | "binary" | "tooLarge" | "error";
  error?: string;
  /** set when status is "image" */
  image?: { src: string; size: number };
  dirty: boolean;
  /** the file changed (or vanished) on disk while it had unsaved edits */
  disk?: "changed" | "deleted";
}

export interface EditorCallbacks {
  onSave: () => void;
  onQuickOpen: () => void;
  onCursor: (cursor: { line: number; column: number }) => void;
  onSelection: (selection: { startLine: number; endLine: number; text: string } | null) => void;
}

const viewStates = new Map<string, Monaco.editor.ICodeEditorViewState | null>();

export interface RevealRequest {
  path: string;
  line: number;
  column: number;
  length: number;
  nonce: number;
}

function MonacoHost({ monaco, model, theme, callbacks, reveal }: { monaco: typeof Monaco; model: Monaco.editor.ITextModel; theme: string; callbacks: EditorCallbacks; reveal: RevealRequest | null }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const cb = useRef(callbacks);
  cb.current = callbacks;

  useEffect(() => {
    if (!host.current) return;
    const instance = monaco.editor.create(host.current, {
      model: null,
      theme,
      automaticLayout: true,
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      renderWhitespace: "selection",
      tabSize: 2,
    });
    editor.current = instance;
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => cb.current.onSave());
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => cb.current.onQuickOpen());
    const cursor = instance.onDidChangeCursorPosition((event) => cb.current.onCursor({ line: event.position.lineNumber, column: event.position.column }));
    const selection = instance.onDidChangeCursorSelection((event) => {
      const range = event.selection;
      const current = instance.getModel();
      if (!current || range.isEmpty()) {
        cb.current.onSelection(null);
        return;
      }
      cb.current.onSelection({ startLine: range.startLineNumber, endLine: range.endLineNumber, text: current.getValueInRange(range) });
    });
    return () => {
      cursor.dispose();
      selection.dispose();
      const current = instance.getModel();
      if (current) viewStates.set(current.uri.toString(), instance.saveViewState());
      instance.dispose();
      editor.current = null;
    };
    // the theme is global (setTheme below); recreating the editor would lose state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monaco]);

  useEffect(() => { monaco.editor.setTheme(theme); }, [monaco, theme]);

  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    const previous = instance.getModel();
    if (previous === model) return;
    if (previous) viewStates.set(previous.uri.toString(), instance.saveViewState());
    instance.setModel(model);
    const saved = viewStates.get(model.uri.toString());
    if (saved) instance.restoreViewState(saved);
    const position = instance.getPosition();
    if (position) cb.current.onCursor({ line: position.lineNumber, column: position.column });
    cb.current.onSelection(null);
    instance.focus();
  }, [model]);

  useEffect(() => {
    const instance = editor.current;
    if (!instance || !reveal || instance.getModel() !== model) return;
    instance.revealLineInCenter(reveal.line);
    instance.setSelection({ startLineNumber: reveal.line, startColumn: reveal.column, endLineNumber: reveal.line, endColumn: reveal.column + reveal.length });
    instance.focus();
  }, [reveal, model]);

  return <div ref={host} className="absolute inset-0" data-testid="ide-editor" />;
}

function DiffHost({ monaco, original, modified, theme }: { monaco: typeof Monaco; original: Monaco.editor.ITextModel; modified: Monaco.editor.ITextModel; theme: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const diff = monaco.editor.createDiffEditor(host.current, {
      theme,
      automaticLayout: true,
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
      fontSize: 13,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    });
    diff.setModel({ original, modified });
    return () => {
      diff.setModel(null);
      diff.dispose();
    };
  }, [monaco, original, modified, theme]);
  return <div ref={host} className="absolute inset-0" data-testid="ide-diff" />;
}

export const EditorArea = memo(function EditorArea({
  monaco,
  theme,
  tabs,
  activeKey,
  model,
  diff,
  callbacks,
  reveal,
  askLabel,
  hasSelection,
  onActivate,
  onClose,
  onAsk,
  onReload,
  onOverwrite,
  onCompareDisk,
}: {
  monaco: typeof Monaco | null;
  theme: string;
  tabs: readonly TabInfo[];
  activeKey: string | null;
  model: Monaco.editor.ITextModel | null;
  diff: { original: Monaco.editor.ITextModel; modified: Monaco.editor.ITextModel } | null;
  callbacks: EditorCallbacks;
  reveal: RevealRequest | null;
  askLabel: string | null;
  hasSelection: boolean;
  onActivate: (key: string) => void;
  onClose: (key: string) => void;
  onAsk: () => void;
  onReload: (path: string) => void;
  onOverwrite: (path: string) => void;
  onCompareDisk: (path: string) => void;
}) {
  const active = tabs.find((tab) => tab.key === activeKey) ?? null;
  const tabList = useRef<HTMLDivElement>(null);
  // a file opened from the explorer lands past the edge when many are open
  useEffect(() => {
    tabList.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeKey]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={tabList} role="tablist" aria-label="Open editors" className="flex h-9 shrink-0 items-stretch overflow-x-auto [&::-webkit-scrollbar]:h-[3px]! border-b border-hairline/60 bg-app">
        {tabs.map((tab) => (
          <div
            key={tab.key}
            role="tab"
            aria-selected={tab.key === activeKey}
            tabIndex={0}
            onClick={() => onActivate(tab.key)}
            onAuxClick={(event) => { if (event.button === 1) onClose(tab.key); }}
            onKeyDown={(event) => { if (event.key === "Enter") onActivate(tab.key); }}
            className={cn(
              "group flex max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-hairline/40 px-3 text-[12.5px]",
              tab.key === activeKey ? "bg-card text-ink" : "text-ink-secondary hover:bg-raised/40",
            )}
            title={tab.path}
          >
            {tab.kind === "diff" && <GitCompare size={12} className="shrink-0 text-sky-400" />}
            <span className={cn("truncate", tab.disk && "text-amber-400")}>{tab.path.slice(tab.path.lastIndexOf("/") + 1)}{tab.kind === "diff" ? ` (${tab.label ?? "diff"})` : ""}</span>
            <button
              type="button"
              aria-label={`Close ${tab.path}`}
              onClick={(event) => { event.stopPropagation(); onClose(tab.key); }}
              className="relative flex size-4 shrink-0 items-center justify-center rounded hover:bg-raised"
            >
              {tab.dirty ? (
                <>
                  <Circle size={8} className="fill-current group-hover:hidden" />
                  <X size={12} className="hidden group-hover:block" />
                </>
              ) : <X size={12} className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100" />}
            </button>
          </div>
        ))}
      </div>
      {active && (
        <nav aria-label="Breadcrumbs" className="flex h-6 shrink-0 items-center gap-0.5 overflow-hidden bg-card px-3 text-[11.5px] text-ink-tertiary">
          {active.path.split("/").map((part, index, parts) => (
            <span key={index} className="flex items-center gap-0.5">
              {index > 0 && <ChevronRight size={11} />}
              <span className={index === parts.length - 1 ? "text-ink-secondary" : undefined}>{part}</span>
            </span>
          ))}
        </nav>
      )}
      {active?.disk && (
        <div role="alert" className="flex items-center gap-2 border-b border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-[12px] text-ink">
          <AlertTriangle size={13} className="shrink-0 text-amber-400" />
          <span className="flex-1">{active.disk === "deleted" ? "This file was deleted on disk. Saving recreates it." : "This file changed on disk (often a bot's edit) while you had unsaved changes."}</span>
          {active.disk === "changed" && <button type="button" onClick={() => onCompareDisk(active.path)} className="rounded px-1.5 py-0.5 text-accent hover:bg-raised">Compare</button>}
          {active.disk === "changed" && <button type="button" onClick={() => onReload(active.path)} className="rounded px-1.5 py-0.5 text-accent hover:bg-raised">Use disk version</button>}
          <button type="button" onClick={() => onOverwrite(active.path)} className="rounded px-1.5 py-0.5 text-accent hover:bg-raised">Keep mine and save</button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 bg-card">
        {!active ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-[12.5px] text-ink-tertiary">
            <span>Open a file from the explorer, or press {shortcutLabel("P")}.</span>
            <span>Select code and ask the assistant about it. Ctrl+` opens a terminal.</span>
          </div>
        ) : active.status === "image" && active.image ? (
          <ImagePreview key={active.image.src} src={active.image.src} size={active.image.size} name={active.path.slice(active.path.lastIndexOf("/") + 1)} />
        ) : active.status === "loading" || !monaco ? (
          <div className="flex h-full items-center justify-center text-ink-tertiary"><Loader2 size={16} className="animate-spin" /></div>
        ) : active.status !== "ready" ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[12.5px] text-ink-tertiary">
            <FileWarning size={18} />
            {active.status === "binary" ? "This file is binary and is not shown in the editor."
              : active.status === "tooLarge" ? "This file is larger than 5 MB and is not opened in the editor."
              : active.error ?? "This file could not be opened."}
          </div>
        ) : active.kind === "diff" && diff ? (
          <DiffHost monaco={monaco} original={diff.original} modified={diff.modified} theme={theme} />
        ) : model ? (
          <MonacoHost monaco={monaco} model={model} theme={theme} callbacks={callbacks} reveal={reveal?.path === active.path ? reveal : null} />
        ) : null}
        {askLabel && hasSelection && active?.kind === "file" && (
          <button
            type="button"
            onClick={onAsk}
            className="absolute right-6 top-2 z-10 flex items-center gap-1.5 whitespace-nowrap rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-accent-ink shadow-lg"
          >
            <Sparkles size={12} /> {askLabel}
          </button>
        )}
      </div>
    </div>
  );
});
