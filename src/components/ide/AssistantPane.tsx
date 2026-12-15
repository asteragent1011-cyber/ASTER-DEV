// The IDE's assistant: the workspace's one bound bot task or room, shown
// with the app's own ChatView / GroupView — the same approvals, cards,
// digests and A2UI as everywhere else. Nothing here runs a turn itself.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Bot as BotIcon, Code2, Loader2, Users, UsersRound } from "lucide-react";

import { useStore, type Bot, type Group } from "@/state/store";
import { ChatView } from "@/components/ChatView";
import { GroupView } from "@/components/GroupView";
import { CompactChatContext } from "@/components/chat-compact";
import { BotAvatar } from "@/components/Avatar";
import { cn } from "@/lib/cn";
import { splitCodingBlobs } from "@/lib/ide/workbench";
import type { IdeWorkspace } from "@/lib/ide/api";

/** Other conversations working in this folder right now: the server lets
 * one thread at a time run there (409 workspace_busy). */
export function busyElsewhere(root: string, bots: readonly Bot[], groups: readonly Group[], boundThreadId?: string) {
  const out: Array<{ kind: "bot" | "room"; id: string; threadId: string; name: string; title?: string }> = [];
  for (const bot of bots) {
    for (const task of bot.tasks ?? []) {
      const busy = task.busy ?? (task.activity === "working" || task.activity === "waiting-on-you");
      if (busy && task.cwd === root && task.threadId !== boundThreadId) out.push({ kind: "bot", id: bot.id, threadId: task.threadId, name: bot.name, title: task.title });
    }
  }
  for (const group of groups) {
    if (group.dm || !group.working || group.threadId === boundThreadId) continue;
    if ((group.pinnedCwd ?? group.cwd) === root) out.push({ kind: "room", id: group.id, threadId: group.threadId, name: group.name });
  }
  return out;
}

/** Who to put to work: an existing bot or room (with the task to continue,
 * if any), or a dev team made for this folder. */
export type AssistantTarget = { kind: "bot" | "room"; id: string; threadId?: string } | "devTeam";

export const AssistantPane = memo(function AssistantPane({
  workspace,
  onBind,
  onUnbind,
}: {
  workspace: IdeWorkspace;
  onBind: (target: AssistantTarget) => Promise<void>;
  onUnbind: () => void;
}) {
  const { state, dispatch } = useStore();
  const assistant = workspace.assistant;
  const bot = assistant?.kind === "bot" ? state.bots.find((candidate) => candidate.id === assistant.id) : undefined;
  const group = assistant?.kind === "room" ? state.groups.find((candidate) => candidate.id === assistant.id) : undefined;
  const taskExists = bot ? Boolean(bot.tasks?.some((task) => task.threadId === assistant?.threadId))
    : group ? Boolean(group.tasks?.some((task) => task.threadId === assistant?.threadId) || group.threadId === assistant?.threadId) : false;
  const onBoundThread = bot ? bot.threadId === assistant?.threadId : group ? group.threadId === assistant?.threadId : false;

  // Bring the bound task forward once per binding; afterwards a person who
  // switches tasks deliberately gets a notice, not a tug-of-war.
  const pulled = useRef<string | null>(null);
  useEffect(() => {
    if (!assistant || !taskExists || onBoundThread || pulled.current === assistant.threadId) return;
    pulled.current = assistant.threadId;
    if (assistant.kind === "bot") dispatch({ type: "switchTask", botId: assistant.id, threadId: assistant.threadId, keepView: true });
    else dispatch({ type: "switchGroupTask", groupId: assistant.id, threadId: assistant.threadId });
  }, [assistant, taskExists, onBoundThread, dispatch]);

  // Choosing the other kind while the present assistant stays bound.
  const [choosing, setChoosing] = useState<"bot" | "room" | null>(null);

  const busy = useMemo(() => busyElsewhere(workspace.root, state.bots, state.groups, assistant?.threadId), [workspace.root, state.bots, state.groups, assistant?.threadId]);

  if (!assistant || (!bot && !group) || !taskExists) {
    return <AssistantPicker missing={Boolean(assistant)} onBind={onBind} />;
  }
  if (choosing) {
    return (
      <AssistantPicker
        only={choosing}
        onBack={() => setChoosing(null)}
        onBind={(target) => onBind(target).finally(() => setChoosing(null))}
      />
    );
  }

  const switchTo = (kind: "bot" | "room") => {
    if (kind === assistant.kind) return;
    const earlier = workspace.recent?.[kind];
    const known = earlier && (kind === "bot" ? state.bots : state.groups).some((candidate) => candidate.id === earlier.id);
    if (known) void onBind(earlier);
    else setChoosing(kind);
  };

  const jump = (target: (typeof busy)[number]) => {
    dispatch({ type: "select", id: target.id });
    if (target.kind === "bot") dispatch({ type: "switchTask", botId: target.id, threadId: target.threadId });
    else dispatch({ type: "switchGroupTask", groupId: target.id, threadId: target.threadId });
    dispatch({ type: "showChat" });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-hairline/60 px-3 text-[12px]">
        <div role="group" aria-label="Work with" className="flex shrink-0 rounded-md bg-raised/60 p-0.5">
          {(["bot", "room"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={assistant.kind === kind}
              onClick={() => switchTo(kind)}
              title={kind === "bot" ? "Work with one blob" : "Work with a room"}
              className={cn("flex items-center gap-1 rounded px-1.5 py-0.5", assistant.kind === kind ? "bg-card text-ink" : "text-ink-secondary hover:text-ink")}
            >
              {kind === "bot" ? <BotIcon size={12} /> : <Users size={12} />}
              {kind === "bot" ? "Blob" : "Room"}
            </button>
          ))}
        </div>
        <span className="max-w-[50%] truncate font-medium text-ink">{bot?.name ?? group?.name}</span>
        <span className="min-w-0 flex-1 truncate text-ink-tertiary">· works in {workspace.name}</span>
        <button type="button" onClick={onUnbind} className="shrink-0 rounded px-1.5 py-0.5 text-ink-secondary hover:bg-raised hover:text-ink">{bot ? "Change Blob" : "Change Room"}</button>
      </div>
      {busy.length > 0 && (
        <div role="status" className="flex items-center gap-2 border-b border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-[12px] text-ink">
          <AlertTriangle size={13} className="shrink-0 text-amber-400" />
          <span className="min-w-0 flex-1 truncate">{busy[0]!.name}{busy[0]!.title ? ` · ${busy[0]!.title}` : ""} is working in this folder; new turns here wait for it.</span>
          <button type="button" onClick={() => jump(busy[0]!)} className="shrink-0 rounded px-1.5 py-0.5 text-accent hover:bg-raised">Jump to busy thread</button>
        </div>
      )}
      {!onBoundThread && (
        <div className="flex items-center gap-2 border-b border-hairline/60 px-3 py-1.5 text-[12px] text-ink-secondary">
          <span className="flex-1">Showing another task of this {bot ? "blob" : "room"}.</span>
          <button
            type="button"
            onClick={() => assistant.kind === "bot"
              ? dispatch({ type: "switchTask", botId: assistant.id, threadId: assistant.threadId, keepView: true })
              : dispatch({ type: "switchGroupTask", groupId: assistant.id, threadId: assistant.threadId })}
            className="rounded px-1.5 py-0.5 text-accent hover:bg-raised"
          >
            Back to the IDE task
          </button>
        </div>
      )}
      <div className="ide-assistant relative flex min-h-0 flex-1">
        <CompactChatContext.Provider value={true}>
          {bot ? <ChatView bot={bot} /> : group ? <GroupView group={group} /> : null}
        </CompactChatContext.Provider>
      </div>
    </div>
  );
});

function AssistantPicker({ missing = false, only, onBack, onBind }: {
  missing?: boolean;
  /** Offer only blobs, or only rooms. */
  only?: "bot" | "room";
  onBack?: () => void;
  onBind: (target: AssistantTarget) => Promise<void>;
}) {
  const { state } = useStore();
  const [pending, setPending] = useState<string | null>(null);
  const rooms = state.groups.filter((group) => !group.dm);
  // Coding blobs first (title / description / soul, or already used here).
  const blobs = useMemo(() => splitCodingBlobs(state.bots), [state.bots]);
  const pick = (target: AssistantTarget) => {
    setPending(target === "devTeam" ? target : target.id);
    void onBind(target).finally(() => setPending(null));
  };
  const blobRow = (bot: Bot) => {
    const about = bot.title || bot.description;
    return (
      <button key={bot.id} type="button" disabled={pending !== null} onClick={() => pick({ kind: "bot", id: bot.id })} title={bot.description || undefined} className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-[13px] text-ink hover:bg-raised/60 disabled:opacity-60">
        <span className="shrink-0"><BotAvatar bot={bot} size={22} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{bot.name}</span>
          {about && <span className="block truncate text-[11.5px] text-ink-tertiary">{about}</span>}
        </span>
        {pending === bot.id && <Loader2 size={12} className="shrink-0 animate-spin" />}
      </button>
    );
  };
  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto p-4">
      {onBack && (
        <button type="button" onClick={onBack} className="mb-2 flex items-center gap-1 self-start rounded px-1 py-0.5 text-[12px] text-ink-secondary hover:bg-raised hover:text-ink">
          <ArrowLeft size={13} /> Back
        </button>
      )}
      <h2 className="text-[14px] font-semibold text-ink">{only === "room" ? "Which room works on this project?" : only === "bot" ? "Which blob works on this project?" : "Who works on this project?"}</h2>
      <p className="mt-1 text-[12px] leading-snug text-ink-secondary">
        {missing ? "The IDE task this workspace used is gone. Pick again — a new task opens in this folder." : "A new task opens in this folder: its turns edit these files, are checkpointed, and ask for approval like any other."}
      </p>
      {only !== "room" && blobs.coding.length > 0 && (
        <>
          <div className="mt-4 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary"><Code2 size={12} /> Coding blobs</div>
          <div className="mt-1 space-y-0.5">{blobs.coding.map(blobRow)}</div>
        </>
      )}
      {only !== "room" && blobs.other.length > 0 && (
        <>
          <div className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">{blobs.coding.length > 0 ? "Other blobs" : "Blobs"}</div>
          {blobs.coding.length === 0 && (
            <p className="mt-0.5 text-[11.5px] leading-snug text-ink-tertiary">None of your blobs is about coding yet (its title, description or soul). Any of them can still work here.</p>
          )}
          <div className="mt-1 space-y-0.5">{blobs.other.map(blobRow)}</div>
        </>
      )}
      {only !== "bot" && (
        <>
          <div className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">Rooms</div>
          <button type="button" disabled={pending !== null} onClick={() => pick("devTeam")} className="mt-1 flex w-full items-center gap-2 rounded border border-dashed border-hairline px-2 py-1.5 text-left text-[13px] text-ink hover:bg-raised/60 disabled:opacity-60">
            <UsersRound size={13} className="shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block">New dev team</span>
              <span className="block text-[11.5px] leading-snug text-ink-tertiary">Makes a room with three new blobs: Architect leads, Coder edits, Reviewer checks.</span>
            </span>
            {pending === "devTeam" && <Loader2 size={12} className="shrink-0 animate-spin" />}
          </button>
          <div className="mt-1 space-y-0.5">
            {rooms.map((group) => (
              <button key={group.id} type="button" disabled={pending !== null} onClick={() => pick({ kind: "room", id: group.id })} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] text-ink hover:bg-raised/60 disabled:opacity-60">
                <Users size={13} className="shrink-0 text-ink-secondary" />
                <span className="flex-1 truncate">{group.name}</span>
                {pending === group.id && <Loader2 size={12} className="animate-spin" />}
              </button>
            ))}
          </div>
          {rooms.length > 0 && <p className="mt-2 text-[11.5px] text-ink-tertiary">A room's desk moves to this folder for all its members.</p>}
        </>
      )}
    </div>
  );
}
