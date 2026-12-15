// The checkpoint timeline: one row per state of the folder a turn started
// from, newest first. A row compares that state with the folder as it is
// now, and can put the files back (the same restore the chat's API has).
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { History, Loader2, RefreshCw, Undo2 } from "lucide-react";

import { useStore } from "@/state/store";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/memory";
import { ideApi, type IdeWorkspace } from "@/lib/ide/api";
import { digestPaths, isUndoPoint, restoreSteps } from "@/lib/ide/timeline";
import { baseName, parentOf } from "@/lib/ide/workbench";
import { BotAvatar } from "@/components/Avatar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { CheckpointFileChange, TimelineEntry } from "../../../shared/ide/checkpoints";
import { errorText } from "./useDocuments";

const STATUS: Record<CheckpointFileChange["status"], { letter: string; tone: string }> = {
  changed: { letter: "M", tone: "text-amber-400" },
  added: { letter: "A", tone: "text-emerald-400" },
  deleted: { letter: "D", tone: "text-red-400" },
};

/** Files a turn row names before "and N more". */
const NAMED_FILES = 4;

export interface CheckpointsPanelProps {
  workspace: IdeWorkspace;
  /** Changes when the timeline may have (timelineRevision). */
  revision: string;
  /** Bring this checkpoint into view and compare it. */
  focus: { hash: string; nonce: number } | null;
  onOpenDiff: (path: string, entry: TimelineEntry) => void;
  onError: (message: string) => void;
}

export const CheckpointsPanel = memo(function CheckpointsPanel({ workspace, revision, focus, onOpenDiff, onError }: CheckpointsPanelProps) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [open, setOpen] = useState<{ hash: string; files: CheckpointFileChange[] } | null>(null);
  const [restoring, setRestoring] = useState<{ entry: TimelineEntry; files: CheckpointFileChange[] } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const { id, root } = workspace;

  const refresh = useCallback(
    () => ideApi.checkpoints(id).then(setEntries).catch((error: unknown) => { setEntries([]); onError(errorText(error)); }),
    [id, onError],
  );
  const assistant = workspace.assistant?.id;
  useEffect(() => { void refresh(); }, [refresh, revision, assistant]);

  /** One request at a time: the rows' buttons wait for it. */
  const run = async (entry: TimelineEntry, work: () => Promise<void>) => {
    setPending(entry.hash);
    try {
      await work();
    } catch (error) {
      onError(errorText(error));
    } finally {
      setPending(null);
    }
  };

  const compare = useCallback(async (entry: TimelineEntry) => {
    const { files } = await ideApi.checkpointDiff(id, entry.hash);
    setOpen({ hash: entry.hash, files });
    if (files.length === 1 && files[0]) onOpenDiff(files[0].path, entry);
  }, [id, onOpenDiff]);

  const askRestore = async (entry: TimelineEntry) => {
    const { files } = await ideApi.checkpointDiff(id, entry.hash);
    if (files.length) setRestoring({ entry, files });
    else setOpen({ hash: entry.hash, files });
  };

  const restore = async (entry: TimelineEntry) => {
    try {
      await ideApi.restoreCheckpoint(entry.botId, root, entry.hash);
      setOpen(null);
      await refresh();
    } finally {
      setRestoring(null);
    }
  };

  // "Open in IDE" on a digest names a checkpoint; answer each request once
  const answered = useRef(0);
  useEffect(() => {
    if (!focus || !entries || answered.current === focus.nonce) return;
    answered.current = focus.nonce;
    const show = async () => {
      const entry = entries.find((candidate) => candidate.hash === focus.hash);
      if (!entry) throw new Error("That checkpoint is no longer kept.");
      document.getElementById(`checkpoint-${entry.hash}`)?.scrollIntoView({ block: "nearest" });
      await compare(entry);
    };
    show().catch((error: unknown) => onError(errorText(error)));
  }, [focus, entries, compare, onError]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Checkpoints</span>
        <button type="button" aria-label="Refresh" title="Refresh" onClick={() => void refresh()} className="rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink">
          <RefreshCw size={13} />
        </button>
      </div>
      {entries?.length === 0 && (
        <p className="px-3 text-[12px] leading-snug text-ink-tertiary">
          {workspace.assistant ? "No checkpoints yet. ASTER takes one before each turn that works in this folder." : "Pick who works on this project first. ASTER then takes a checkpoint before each of their turns."}
        </p>
      )}
      <ol className="min-h-0 flex-1 overflow-auto pb-4">
        {entries?.map((entry) => (
          <CheckpointRow
            key={`${entry.botId}:${entry.hash}`}
            entry={entry}
            files={open?.hash === entry.hash ? open.files : null}
            pending={pending === entry.hash}
            disabled={pending !== null}
            onToggle={() => { if (open?.hash === entry.hash) setOpen(null); else void run(entry, () => compare(entry)); }}
            onOpenDiff={(path) => onOpenDiff(path, entry)}
            onRestore={() => void run(entry, () => askRestore(entry))}
          />
        ))}
      </ol>
      {restoring && (
        <ConfirmDialog
          open
          tone="neutral"
          icon={<Undo2 size={18} />}
          title={isUndoPoint(restoring.entry) ? "Undo that restore?" : "Restore to before this turn?"}
          body={`This changes ${restoring.files.length === 1 ? "1 file" : `${restoring.files.length} files`} in ${workspace.name}. The files as they are now are kept as a checkpoint, so you can undo it. Files git ignores are left alone.`}
          details={(
            <ul className="mt-3 max-h-52 overflow-auto rounded-lg border border-hairline/40 py-1 text-[12px]">
              {restoreSteps(restoring.files).map((step) => (
                <li key={step.path} className="flex items-center gap-3 px-3 py-0.5">
                  <span className="min-w-0 flex-1 truncate text-ink" title={step.path}>{step.path}</span>
                  <span className={cn("shrink-0", step.effect === "removed" ? "text-danger" : "text-ink-tertiary")}>{step.effect}</span>
                </li>
              ))}
            </ul>
          )}
          confirmLabel="Restore files"
          pending={pending !== null}
          onCancel={() => setRestoring(null)}
          onConfirm={() => void run(restoring.entry, () => restore(restoring.entry))}
        />
      )}
    </div>
  );
});

function CheckpointRow({ entry, files, pending, disabled, onToggle, onOpenDiff, onRestore }: {
  entry: TimelineEntry;
  /** What differs from now, once asked for. */
  files: CheckpointFileChange[] | null;
  pending: boolean;
  disabled: boolean;
  onToggle: () => void;
  onOpenDiff: (path: string) => void;
  onRestore: () => void;
}) {
  const { state } = useStore();
  const bot = state.bots.find((candidate) => candidate.id === entry.botId);
  const undo = isUndoPoint(entry);
  // the turn that did the work: later ones share the checkpoint only when
  // the ones before changed nothing
  const turn = entry.turns.at(-1);
  const engine = turn?.engine && (state.instances.find((instance) => instance.instanceId === turn.engine?.instanceId)?.displayName ?? turn.engine.driver);
  const paths = digestPaths(turn?.files);
  const more = paths.length - NAMED_FILES + (turn?.files?.truncated ?? 0);
  const action = "rounded px-1.5 py-0.5 text-accent hover:bg-raised disabled:opacity-60";
  return (
    <li id={`checkpoint-${entry.hash}`} className="border-t border-hairline/40 px-3 py-2 text-[12.5px] first:border-t-0">
      <div className="flex items-center gap-2">
        {undo ? <History size={16} className="mx-0.5 shrink-0 text-ink-tertiary" /> : bot ? <span className="shrink-0"><BotAvatar bot={bot} size={20} /></span> : null}
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{undo ? "Before a restore" : bot?.name ?? "Removed blob"}</span>
        <time className="shrink-0 text-[11px] text-ink-tertiary" dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString()}>{relativeTime(entry.at)}</time>
      </div>
      {engine && <div className="mt-0.5 truncate text-[11px] text-ink-tertiary">{engine}{turn?.engine?.model ? ` · ${turn.engine.model}` : ""}</div>}
      {turn?.reply && <p className="mt-1 line-clamp-2 leading-snug text-ink-secondary">{turn.reply}</p>}
      {paths.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11.5px]">
          {paths.slice(0, NAMED_FILES).map((path) => (
            <button key={path} type="button" title={path} onClick={() => onOpenDiff(path)} className="max-w-full truncate text-ink-secondary underline-offset-2 hover:text-ink hover:underline">{baseName(path)}</button>
          ))}
          {more > 0 && <span className="text-ink-tertiary">and {more} more</span>}
        </div>
      )}
      {turn && paths.length === 0 && <div className="mt-1 text-[11.5px] text-ink-tertiary">{turn.files ? "No files changed" : "Files not compared"}</div>}
      <div className="-ml-1.5 mt-1 flex flex-wrap items-center gap-1 text-[11.5px]">
        <button type="button" aria-expanded={files !== null} disabled={disabled} onClick={onToggle} className={action}>{files ? "Hide diff" : "View diff"}</button>
        <button type="button" disabled={disabled} onClick={onRestore} className={action}>{undo ? "Undo that restore" : "Restore to before this turn"}</button>
        {pending && <Loader2 size={12} className="animate-spin text-ink-tertiary" />}
      </div>
      {files && <ChangedSince files={files} onOpenDiff={onOpenDiff} />}
    </li>
  );
}

function ChangedSince({ files, onOpenDiff }: { files: CheckpointFileChange[]; onOpenDiff: (path: string) => void }) {
  if (files.length === 0) return <p className="mt-1 text-[11.5px] text-ink-tertiary">The folder matches this checkpoint.</p>;
  return (
    <div className="mt-1">
      <div className="text-[11px] text-ink-tertiary">Changed since then · {files.length}</div>
      {files.map((file) => (
        <button key={file.path} type="button" title={file.path} onClick={() => onOpenDiff(file.path)} className="-mx-1 flex w-[calc(100%+8px)] items-center gap-2 rounded-sm px-1 py-[3px] text-left hover:bg-raised/60">
          <span className={cn("truncate", STATUS[file.status].tone)}>{baseName(file.path)}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-ink-tertiary">{parentOf(file.path)}</span>
          {file.additions !== undefined && <span className="shrink-0 text-[11px] tabular-nums text-ink-tertiary">+{file.additions} −{file.deletions}</span>}
          <span className={cn("w-3 shrink-0 text-center font-mono text-[11px]", STATUS[file.status].tone)}>{STATUS[file.status].letter}</span>
        </button>
      ))}
    </div>
  );
}
