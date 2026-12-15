// The IDE's checkpoint timeline: every checkpoint of the workspace folder
// taken for the bot bound to it, or for each member of the bound room,
// joined with the turns that started from it. Checkpoints live in one shadow
// repo per bot (server/checkpoints.ts); the turns come from digest messages.
import type { TurnDigest } from "../../shared/digest.ts";
import * as checkpoints from "../checkpoints.ts";
import type { IdeWorkspace } from "./workspaces.ts";

interface TimelineMessage {
  kind: string;
  turnId?: string;
  digest?: TurnDigest;
  engine?: { instanceId: string; driver: string; model?: string };
}

/** The store reads the timeline needs. */
export interface TimelineStore {
  bot(id: string): object | null | undefined;
  group(id: string): { memberIds: string[] } | null | undefined;
  tasks(botId: string): ReadonlyArray<{ threadId: string; cwd?: string | null }>;
  groupTasks(groupId: string): ReadonlyArray<{ threadId: string; pinnedCwd?: string | null }>;
  messagesFor(threadId: string): readonly TimelineMessage[];
}

export interface TimelineTurn {
  threadId: string;
  turnId: string;
  at: number;
  reply: string;
  files?: TurnDigest["files"];
  engine?: TimelineMessage["engine"];
}

export interface TimelineEntry extends checkpoints.Checkpoint {
  botId: string;
  /** Turns that started from these files, oldest first. A turn that changed
   * nothing shares its checkpoint with the next one. */
  turns: TimelineTurn[];
}

function assistantBots(store: TimelineStore, workspace: IdeWorkspace): string[] {
  const { assistant } = workspace;
  if (!assistant) return [];
  const ids = assistant.kind === "bot" ? [assistant.id] : store.group(assistant.id)?.memberIds ?? [];
  return ids.filter((id) => store.bot(id));
}

function workspaceThreads(store: TimelineStore, workspace: IdeWorkspace, bots: readonly string[]): string[] {
  const direct = bots.flatMap((id) => store.tasks(id)).filter((task) => task.cwd === workspace.root);
  const room = workspace.assistant?.kind === "room"
    ? store.groupTasks(workspace.assistant.id).filter((task) => task.pinnedCwd === workspace.root)
    : [];
  return [...direct, ...room].map((task) => task.threadId);
}

/** Turns by "<botId>:<checkpoint hash>". */
function turnsByCheckpoint(store: TimelineStore, threadIds: readonly string[]): Map<string, TimelineTurn[]> {
  const found = new Map<string, TimelineTurn[]>();
  for (const threadId of threadIds) {
    const messages = store.messagesFor(threadId);
    const engines = new Map(messages.flatMap((message) => (message.turnId && message.engine ? [[message.turnId, message.engine] as const] : [])));
    for (const { digest } of messages) {
      if (!digest?.checkpoint) continue;
      const key = `${digest.botId}:${digest.checkpoint.hash}`;
      const engine = engines.get(digest.turnId);
      const turn: TimelineTurn = {
        threadId,
        turnId: digest.turnId,
        at: digest.at,
        reply: digest.reply,
        ...(digest.files ? { files: digest.files } : {}),
        ...(engine ? { engine } : {}),
      };
      found.set(key, [...(found.get(key) ?? []), turn]);
    }
  }
  return found;
}

export async function listTimeline(store: TimelineStore, workspace: IdeWorkspace): Promise<TimelineEntry[]> {
  const bots = assistantBots(store, workspace);
  const turns = turnsByCheckpoint(store, workspaceThreads(store, workspace, bots));
  const lists = await Promise.all(bots.map(async (botId) =>
    (await checkpoints.listCheckpoints(botId, workspace.root)).map((checkpoint): TimelineEntry => ({
      ...checkpoint,
      botId,
      turns: (turns.get(`${botId}:${checkpoint.hash}`) ?? []).sort((a, b) => a.at - b.at),
    }))));
  // each list is already newest first; a stable sort keeps ties in order
  return lists.flat().sort((a, b) => b.at - a.at);
}

/** Whose checkpoint this is, if the workspace's timeline has it. */
export async function checkpointOwner(store: TimelineStore, workspace: IdeWorkspace, hash: string): Promise<string | null> {
  for (const botId of assistantBots(store, workspace)) {
    const listed = await checkpoints.listCheckpoints(botId, workspace.root);
    if (listed.some((checkpoint) => checkpoint.hash === hash)) return botId;
  }
  return null;
}
