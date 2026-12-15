// Typed calls to the ASTER IDE's server routes (server/routes/ide.ts). The
// desktop window's session adds its owner capability below JavaScript, so
// these are plain same-origin fetches.
import { api } from "@/state/store";
import type { CheckpointFile, CheckpointFileChange, TimelineEntry } from "../../../shared/ide/checkpoints";
import type { ProposedFileEdit } from "../../../shared/ide/file-edits";

export interface IdeAssistant {
  kind: "bot" | "room";
  id: string;
  threadId: string;
}

export interface IdeWorkspace {
  id: string;
  root: string;
  name: string;
  createdAt: number;
  lastOpenedAt: number;
  assistant?: IdeAssistant;
  /** The last bot task and the last room used here. */
  recent?: { bot?: IdeAssistant; room?: IdeAssistant };
  openTabs?: string[];
}

export interface TreeEntry {
  name: string;
  path: string;
  kind: "dir" | "file";
  ignored?: boolean;
}

export type FileRead =
  | { path: string; kind: "text"; content: string; etag: string; size: number }
  | { path: string; kind: "image"; version: string; size: number }
  | { path: string; kind: "binary" | "tooLarge"; size: number };

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  length: number;
  text: string;
}

export interface GitFileStatus {
  path: string;
  index: string;
  worktree: string;
  from?: string;
}

export interface GitStatus {
  repo: boolean;
  branch?: string;
  detached?: boolean;
  ahead?: number;
  behind?: number;
  files: GitFileStatus[];
  truncated?: boolean;
}

export interface ChangeBatch {
  paths?: string[];
  all?: boolean;
}

const base = (id: string) => `/api/ide/workspaces/${encodeURIComponent(id)}`;
const q = (path: string) => `?path=${encodeURIComponent(path)}`;

export const ideApi = {
  list: () => api<{ workspaces: IdeWorkspace[] }>("/api/ide/workspaces").then((body) => body.workspaces),
  open: (root: string) => api<{ workspace: IdeWorkspace }>("/api/ide/workspaces", { method: "POST", body: JSON.stringify({ root }) }).then((body) => body.workspace),
  forget: (id: string) => api(`${base(id)}`, { method: "DELETE" }),
  saveTabs: (id: string, openTabs: string[]) => api(`${base(id)}`, { method: "PATCH", body: JSON.stringify({ openTabs }) }),
  /** With a `threadId`, continues that task if it still works here. */
  bind: (id: string, assistant: Omit<IdeAssistant, "threadId"> & { threadId?: string }) =>
    api<{ workspace: IdeWorkspace }>(`${base(id)}/bind`, { method: "POST", body: JSON.stringify(assistant) }).then((body) => body.workspace),
  /** Three new bots and a room of them that works in `root`; the room's id. */
  createDevTeam: (root: string) =>
    api<{ room: { id: string } }>("/api/room-presets/dev-team", { method: "POST", body: JSON.stringify({ cwd: root }) }).then((body) => body.room.id),
  unbind: (id: string) => api<{ workspace: IdeWorkspace }>(`${base(id)}/unbind`, { method: "POST" }).then((body) => body.workspace),
  tree: (id: string, path: string) => api<{ entries: TreeEntry[]; truncated: boolean }>(`${base(id)}/tree${q(path)}`),
  read: (id: string, path: string) => api<FileRead>(`${base(id)}/file${q(path)}`),
  /** For an <img>; `version` makes a changed picture load again. */
  imageUrl: (id: string, path: string, version: string) => `${base(id)}/image${q(path)}&v=${encodeURIComponent(version)}`,
  write: (id: string, path: string, content: string, etag: string | null) =>
    api<{ path: string; etag: string; size: number }>(`${base(id)}/file`, { method: "PUT", body: JSON.stringify({ path, content, etag }) }),
  mkdir: (id: string, path: string) => api<{ path: string }>(`${base(id)}/mkdir`, { method: "POST", body: JSON.stringify({ path }) }),
  rename: (id: string, from: string, to: string) => api(`${base(id)}/rename`, { method: "POST", body: JSON.stringify({ from, to }) }),
  files: (id: string, signal?: AbortSignal) => api<{ files: string[]; truncated: boolean }>(`${base(id)}/files`, { signal }),
  search: (id: string, query: { query: string; regex?: boolean; caseSensitive?: boolean; include?: string }, signal?: AbortSignal) =>
    api<{ matches: SearchMatch[]; truncated: boolean; engine: string }>(`${base(id)}/search`, { method: "POST", body: JSON.stringify(query), signal }),
  gitStatus: (id: string) => api<GitStatus>(`${base(id)}/git/status`),
  gitHead: (id: string, path: string) => api<{ content: string | null }>(`${base(id)}/git/head${q(path)}`).then((body) => body.content),
  checkpoints: (id: string) => api<{ checkpoints: TimelineEntry[] }>(`/api/ide/checkpoints?ws=${encodeURIComponent(id)}`).then((body) => body.checkpoints),
  /** What differs between a checkpoint and the folder as it is now. */
  checkpointDiff: (id: string, hash: string) => api<{ files: CheckpointFileChange[]; truncated?: number }>(`/api/ide/checkpoints/${hash}/diff?ws=${encodeURIComponent(id)}`),
  checkpointFile: (id: string, hash: string, path: string) =>
    api<CheckpointFile>(`/api/ide/checkpoints/${hash}/file?ws=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`),
  restoreCheckpoint: (botId: string, root: string, hash: string) =>
    api(`/api/bots/${encodeURIComponent(botId)}/checkpoints/restore`, { method: "POST", body: JSON.stringify({ cwd: root, hash }) }),
  /** What an open approval would do to this folder's files. */
  proposedEdits: (id: string, threadId: string, requestId: string) =>
    api<{ files: ProposedFileEdit[]; outside: number }>(`${base(id)}/proposed-edits?thread=${encodeURIComponent(threadId)}&request=${encodeURIComponent(requestId)}`),
  eventsUrl: (id: string) => `${base(id)}/events`,
};

/** The conflict body a stale save gets back (409). */
export interface SaveConflict {
  code: "conflict";
  current: { etag: string; content: string } | null;
}

export function isSaveConflict(body: unknown): body is SaveConflict {
  return Boolean(body) && typeof body === "object" && (body as { code?: unknown }).code === "conflict";
}
