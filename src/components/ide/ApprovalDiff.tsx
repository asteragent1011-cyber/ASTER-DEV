// What an approval would do to files in the folder open in the IDE, as a
// small diff against each file as it is now. The server holds the proposed
// change; the current text comes from the workspace; applying one to the
// other happens here, for looking only.
import { useEffect, useRef, useState } from "react";
import type * as Monaco from "monaco-editor";

import { ApiError } from "@/state/store";
import { t } from "@/lib/i18n";
import { ideApi } from "@/lib/ide/api";
import { languageForPath } from "@/lib/ide/workbench";
import { applyFileChange, type ProposedFileEdit } from "../../../shared/ide/file-edits";
import { applySkinTheme, setupMonaco } from "./monaco-setup";

const MAX_SHOWN = 4;
const MAX_HEIGHT = 240;

interface Preview {
  path: string;
  note?: "newFile" | "deleted";
  /** Absent when there is nothing to show; `problem` says why. */
  texts?: { before: string; after: string };
  problem?: "unavailable" | "notText";
}

async function currentText(workspaceId: string, path: string): Promise<{ text: string | null } | null> {
  try {
    const read = await ideApi.read(workspaceId, path);
    return read.kind === "text" ? { text: read.content } : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { text: null };
    throw error;
  }
}

async function previewOf(workspaceId: string, { path, change }: ProposedFileEdit): Promise<Preview> {
  const current = await currentText(workspaceId, path);
  if (!current) return { path, problem: "notText" };
  const texts = applyFileChange(current.text, change);
  const note = change.kind === "delete" ? "deleted" : current.text === null ? "newFile" : undefined;
  return texts ? { path, note, texts } : { path, problem: "unavailable" };
}

export default function ApprovalDiff({ workspaceId, threadId, requestId }: { workspaceId: string; threadId: string; requestId: string }) {
  const [proposal, setProposal] = useState<{ previews: Preview[]; more: number; outside: number } | null>(null);

  useEffect(() => {
    let live = true;
    const load = async () => {
      const { files, outside } = await ideApi.proposedEdits(workspaceId, threadId, requestId);
      const previews = await Promise.all(files.slice(0, MAX_SHOWN).map((file) => previewOf(workspaceId, file)));
      if (live) setProposal({ previews, more: Math.max(0, files.length - MAX_SHOWN), outside });
    };
    // the card above already says what is asked: no preview is no failure
    load().catch(() => {});
    return () => { live = false; };
  }, [workspaceId, threadId, requestId]);

  if (!proposal?.previews.length) return null;
  return (
    <div className="mt-2 max-h-80 space-y-2 overflow-auto" data-testid="approval-diff">
      {proposal.previews.map((preview) => (
        <section key={preview.path} aria-label={t("approval.diff.aria", { path: preview.path })} className="overflow-hidden rounded-lg border border-hairline/50">
          <div className="flex items-center gap-2 px-2.5 py-1 text-[12px]">
            <span className="min-w-0 truncate font-mono text-ink" title={preview.path}>{preview.path}</span>
            {preview.note && <span className="shrink-0 text-ink-secondary">{t(`approval.diff.${preview.note}`)}</span>}
          </div>
          {preview.texts && <InlineDiff path={preview.path} {...preview.texts} />}
          {preview.problem && <p className="px-2.5 pb-1.5 text-[12px] text-ink-secondary">{t(`approval.diff.${preview.problem}`)}</p>}
        </section>
      ))}
      {proposal.more > 0 && <p className="text-[12px] text-ink-secondary">{t("approval.diff.more", { count: proposal.more })}</p>}
      {proposal.outside > 0 && <p className="text-[12px] text-warning">{t("approval.diff.outside", { count: proposal.outside })}</p>}
    </div>
  );
}

const DIFF_OPTIONS: Monaco.editor.IDiffEditorConstructionOptions = {
  automaticLayout: true,
  readOnly: true,
  domReadOnly: true,
  renderSideBySide: false,
  renderOverviewRuler: false,
  hideUnchangedRegions: { enabled: true, contextLineCount: 2, minimumLineCount: 2 },
  scrollBeyondLastLine: false,
  scrollbar: { alwaysConsumeMouseWheel: false },
  minimap: { enabled: false },
  lineNumbersMinChars: 3,
  lineDecorationsWidth: 14,
  fontSize: 12,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};

function InlineDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(60);

  useEffect(() => {
    if (!host.current) return;
    const monaco = setupMonaco();
    const language = languageForPath(path, monaco.languages.getLanguages());
    const original = monaco.editor.createModel(before, language);
    const modified = monaco.editor.createModel(after, language);
    const diff = monaco.editor.createDiffEditor(host.current, { ...DIFF_OPTIONS, theme: applySkinTheme(monaco) });
    diff.setModel({ original, modified });
    const editor = diff.getModifiedEditor();
    const fit = () => setHeight(Math.min(MAX_HEIGHT, Math.max(24, editor.getContentHeight())));
    const listeners = [editor.onDidContentSizeChange(fit), diff.onDidUpdateDiff(fit)];
    return () => {
      for (const listener of listeners) listener.dispose();
      diff.setModel(null);
      diff.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [path, before, after]);

  return <div ref={host} style={{ height }} />;
}
