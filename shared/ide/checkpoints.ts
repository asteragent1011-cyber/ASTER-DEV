// Checkpoints as the ASTER IDE's timeline shows them (server/ide/timeline.ts
// builds it, CheckpointsPanel renders it).
import type { DigestFiles } from "../digest.ts";

export interface TimelineTurn {
  threadId: string;
  turnId: string;
  at: number;
  /** First sentence of the reply. */
  reply: string;
  /** Files this turn changed; absent when they could not be compared. */
  files?: DigestFiles;
  engine?: { instanceId: string; driver: string; model?: string };
}

export interface TimelineEntry {
  hash: string;
  at: number;
  label: string;
  botId: string;
  /** Turns that started from these files, oldest first. A turn that changed
   * nothing shares its checkpoint with the next one. */
  turns: TimelineTurn[];
}

export interface CheckpointFileChange {
  path: string;
  status: "changed" | "added" | "deleted";
  /** Line counts; absent for a binary file. */
  additions?: number;
  deletions?: number;
}

export type CheckpointFile =
  | { kind: "text"; content: string }
  | { kind: "missing" | "binary" | "tooLarge" };

/** The label of the checkpoint a restore takes of what it replaces. */
export const BEFORE_RESTORE_LABEL = "before restore";
