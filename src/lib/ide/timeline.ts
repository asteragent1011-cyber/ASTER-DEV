// Pure helpers behind the IDE's checkpoints panel.
import { BEFORE_RESTORE_LABEL, type CheckpointFileChange, type TimelineEntry } from "../../../shared/ide/checkpoints";
import type { DigestFiles, TurnDigest } from "../../../shared/digest";

/** Every path a turn touched. */
export function digestPaths(files: DigestFiles | undefined): string[] {
  return files ? [...files.changed, ...files.added, ...files.deleted] : [];
}

/** The checkpoint a restore took of what it replaced: its undo. */
export function isUndoPoint(entry: TimelineEntry): boolean {
  return entry.label === BEFORE_RESTORE_LABEL && entry.turns.length === 0;
}

export interface RestoreStep {
  path: string;
  /** What happens to the file on disk. */
  effect: "reverted" | "removed" | "brought back";
}

/** A diff from the checkpoint to now, read backwards: what restoring does. */
export function restoreSteps(files: readonly CheckpointFileChange[]): RestoreStep[] {
  return files.map(({ path, status }) => ({
    path,
    effect: status === "added" ? "removed" : status === "deleted" ? "brought back" : "reverted",
  }));
}

/** Changes whenever the timeline may have: a turn starts or ends, or its
 * digest learns which files it changed. */
export function timelineRevision(busy: boolean, messages: ReadonlyArray<{ id: string; digest?: TurnDigest }>): string {
  const last = messages.findLast((message) => message.digest);
  return `${busy}:${last?.id ?? ""}:${last?.digest?.files ? "files" : ""}`;
}
