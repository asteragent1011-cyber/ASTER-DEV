// The workbench's bottom line: branch, profile, the assistant's engine and
// approval mode, Dev Mode, cursor and language.
import { memo, useEffect, useState } from "react";
import { Code2, GitBranch, TerminalSquare, UserRound, Users } from "lucide-react";

import { currentTaskBot, useStore } from "@/state/store";
import { useDevMode } from "@/lib/dev-overlay";
import { BotAvatar } from "@/components/Avatar";
import { ThreadApprovalControl } from "@/components/ThreadApprovalControl";
import type { GitStatus, IdeWorkspace } from "@/lib/ide/api";

function useProfileName(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    const profiles = window.ogb?.profiles;
    if (!profiles) return;
    let live = true;
    profiles.list().then((state) => {
      if (!live || !state.enabled) return;
      setName(state.profiles.find((profile) => profile.id === state.activeProfileId)?.name ?? null);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  return name;
}

export const StatusBar = memo(function StatusBar({
  workspace,
  git,
  cursor,
  language,
  terminalOpen,
  onToggleTerminal,
  onOpenScm,
}: {
  workspace: IdeWorkspace;
  git: GitStatus | null;
  cursor: { line: number; column: number } | null;
  language: string | null;
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onOpenScm: () => void;
}) {
  const { state } = useStore();
  const devMode = useDevMode();
  const profile = useProfileName();
  const assistant = workspace.assistant;
  const bot = assistant?.kind === "bot" ? state.bots.find((candidate) => candidate.id === assistant.id) : undefined;
  const group = assistant?.kind === "room" ? state.groups.find((candidate) => candidate.id === assistant.id) : undefined;
  const taskBot = bot && assistant ? currentTaskBot(bot, assistant.threadId) : undefined;
  // In a room, the member speaking now is the brain at work.
  const speaker = group?.busyBotId ? state.bots.find((candidate) => candidate.id === group.busyBotId) : undefined;
  const engineBot = taskBot ?? speaker;
  const roomState = speaker ? null : group?.working ? "choosing who answers" : "nobody is speaking";
  const engine = engineBot ? state.instances.find((instance) => instance.instanceId === engineBot.modelSelection.instanceId) : undefined;

  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 border-t border-hairline/60 bg-card px-2 text-[11.5px] text-ink-secondary" aria-label="Status bar">
      {git?.repo && (
        <button type="button" onClick={onOpenScm} className="flex items-center gap-1 hover:text-ink" title="Source control">
          <GitBranch size={12} />
          <span>{git.branch}{git.files.length ? "*" : ""}</span>
          {(git.ahead || git.behind) ? <span>↑{git.ahead ?? 0}↓{git.behind ?? 0}</span> : null}
        </button>
      )}
      {profile && (
        <span className="flex items-center gap-1" title="ASTER profile"><UserRound size={12} />{profile}</span>
      )}
      {group && (
        <span className="flex min-w-0 items-center gap-1" title="Who is speaking in the room">
          {speaker ? <BotAvatar bot={speaker} size={14} /> : <Users size={12} className="shrink-0" />}
          <span className="truncate">{speaker ? `${speaker.name} is speaking` : `${group.name}: ${roomState}`}</span>
        </span>
      )}
      {engine && (
        <span className="flex min-w-0 items-center gap-1 truncate" title={group ? "The speaker's engine" : "The assistant's engine"}>
          <Code2 size={12} className="shrink-0" />
          {engine.displayName}{engineBot?.modelSelection.model ? ` · ${engineBot.modelSelection.model}` : ""}
        </span>
      )}
      {taskBot && (
        <span className="ide-status-approval flex items-center" title="Approval mode for this task">
          <ThreadApprovalControl bot={taskBot} pill menuDirection="up" align="left" />
        </span>
      )}
      {devMode && <span className="rounded bg-accent/25 px-1 font-mono text-[10px] text-ink">DEV</span>}
      <div className="flex-1" />
      {cursor && <span>Ln {cursor.line}, Col {cursor.column}</span>}
      {language && <span>{language}</span>}
      <button type="button" onClick={onToggleTerminal} aria-pressed={terminalOpen} className="flex items-center gap-1 hover:text-ink" title="Toggle terminal (Ctrl+`)">
        <TerminalSquare size={12} />
      </button>
    </footer>
  );
});
