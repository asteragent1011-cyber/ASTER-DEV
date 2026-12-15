// What the project and its bots remember: the rule files in the repository,
// shared by every bot that works here, and each bot's own memory with its
// topics and history. Everything opens in the editor; saving goes through
// the same conflict check as any file (src/lib/ide/documents.ts).
import { memo, useCallback, useEffect, useState } from "react";
import { Brain, FileText, Plus } from "lucide-react";

import type { Bot } from "@/state/store";
import { cn } from "@/lib/cn";
import { ideApi } from "@/lib/ide/api";
import { memoryDocPath } from "@/lib/ide/documents";
import { PROJECT_MEMORY_FILES } from "@/lib/ide/workbench";
import {
  capacityStatus, fetchMemoryJournal, fetchMemoryOverview, relativeTime, revertMemoryChange, topicFileName,
  type MemoryJournalRow, type MemoryOverview,
} from "@/lib/memory";
import { BotAvatar } from "@/components/Avatar";
import { MemoryJournalList } from "@/components/bot-settings/MemorySection";
import { errorText } from "./useDocuments";

const ROW = "flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[12.5px]";

export interface MemoryPanelProps {
  workspaceId: string;
  /** which PROJECT_MEMORY_FILES exist, as the workbench last checked */
  present: readonly string[];
  /** the bound bot, or the bound room's members */
  bots: readonly Bot[];
  /** Changes when a bot may have written to its memory. */
  revision: string;
  onOpen: (path: string) => void;
  onProjectFilesChanged: () => void;
  /** A memory file was put back to an earlier version. */
  onReverted: (path: string) => void;
  onError: (message: string) => void;
}

export const MemoryPanel = memo(function MemoryPanel({ workspaceId, present, bots, revision, onOpen, onProjectFilesChanged, onReverted, onError }: MemoryPanelProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const bot = bots.find((candidate) => candidate.id === picked) ?? bots[0];

  const create = async () => {
    try {
      await ideApi.mkdir(workspaceId, ".aster").catch(() => {});
      await ideApi.write(workspaceId, ".aster/MEMORY.md", "# Project memory\n\nDecisions and conventions every bot on this project should follow.\n", null);
      onProjectFilesChanged();
      onOpen(".aster/MEMORY.md");
    } catch (error) {
      onError(errorText(error));
    }
  };

  return (
    <div className="h-full min-h-0 overflow-auto pb-4">
      <Heading>Project rules</Heading>
      <p className="px-3 pb-2 text-[11.5px] leading-snug text-ink-tertiary">Files in this repository. Every message sent from the IDE points whoever answers at the ones present, so a room shares one set of rules.</p>
      <div className="space-y-0.5 px-1">
        {PROJECT_MEMORY_FILES.map((path) => {
          const exists = present.includes(path);
          return (
            <button key={path} type="button" disabled={!exists} onClick={() => onOpen(path)} className={cn(ROW, "text-ink enabled:hover:bg-raised/60 disabled:text-ink-tertiary")}>
              <FileText size={13} className="shrink-0" />
              <span className="flex-1 truncate">{path}</span>
              {!exists && <span className="text-[11px]">not present</span>}
            </button>
          );
        })}
        {!present.includes(".aster/MEMORY.md") && (
          <button type="button" onClick={() => void create()} className={cn(ROW, "text-accent hover:bg-raised/60")}>
            <Plus size={13} /> Create .aster/MEMORY.md
          </button>
        )}
      </div>

      <div className="mt-3"><Heading>Blob memory</Heading></div>
      {bots.length > 1 && (
        <div role="group" aria-label="Whose memory" className="flex flex-wrap gap-1 px-3 pb-2">
          {bots.map((member) => (
            <button
              key={member.id}
              type="button"
              aria-pressed={member.id === bot?.id}
              onClick={() => setPicked(member.id)}
              className={cn("flex max-w-full items-center gap-1.5 rounded-full py-0.5 pl-1 pr-2 text-[12px]", member.id === bot?.id ? "bg-raised text-ink" : "text-ink-secondary hover:bg-raised/60")}
            >
              <BotAvatar bot={member} size={16} /> <span className="truncate">{member.name}</span>
            </button>
          ))}
        </div>
      )}
      {bot
        ? <BotMemory key={bot.id} bot={bot} revision={revision} onOpen={onOpen} onReverted={onReverted} onError={onError} />
        : <p className="px-3 text-[12px] leading-snug text-ink-tertiary">Pick who works on this project to see what they remember.</p>}
    </div>
  );
});

function Heading({ children }: { children: string }) {
  return <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">{children}</div>;
}

function BotMemory({ bot, revision, onOpen, onReverted, onError }: Pick<MemoryPanelProps, "revision" | "onOpen" | "onReverted" | "onError"> & { bot: Bot }) {
  const [memory, setMemory] = useState<{ overview: MemoryOverview; journal: MemoryJournalRow[] } | null>(null);
  const [reverting, setReverting] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);

  const refresh = useCallback(
    () => Promise.all([fetchMemoryOverview(bot.id), fetchMemoryJournal(bot.id, 30)])
      .then(([overview, journal]) => setMemory({ overview, journal }))
      .catch((error: unknown) => onError(errorText(error))),
    [bot.id, onError],
  );
  useEffect(() => { void refresh(); }, [refresh, revision]);

  const revert = async (row: MemoryJournalRow) => {
    setReverting(row.id);
    try {
      await revertMemoryChange(bot.id, row.id);
      onReverted(memoryDocPath(bot.id, row.path));
      await refresh();
    } catch (error) {
      onError(errorText(error));
    } finally {
      setReverting(null);
    }
  };

  const addTopic = (input: string) => {
    setNaming(false);
    const name = topicFileName(input);
    // an empty page: the first save creates the file
    if (name) onOpen(memoryDocPath(bot.id, `memory/${name}`));
    else if (input.trim()) onError("A topic name needs a letter or a number.");
  };

  const capacity = memory && capacityStatus(memory.overview.index);
  return (
    <>
      <div className="space-y-0.5 px-1">
        <button type="button" onClick={() => onOpen(memoryDocPath(bot.id))} title={capacity?.sentence} className={cn(ROW, "text-ink hover:bg-raised/60")}>
          <Brain size={13} className="shrink-0" />
          <span className="flex-1 truncate">MEMORY.md</span>
          {memory && <span className="shrink-0 text-[11px] tabular-nums text-ink-tertiary">{memory.overview.index.lines} of {memory.overview.index.maxLines} lines</span>}
        </button>
        {memory?.overview.topics.map((topic) => (
          <button key={topic.path} type="button" onClick={() => onOpen(memoryDocPath(bot.id, topic.path))} className={cn(ROW, "text-ink hover:bg-raised/60")}>
            <FileText size={13} className="shrink-0" />
            <span className="flex-1 truncate">{topic.name}</span>
            <span className="shrink-0 text-[11px] text-ink-tertiary">{relativeTime(topic.modifiedAt)}</span>
          </button>
        ))}
        {naming ? (
          <input
            autoFocus
            aria-label="Topic name"
            placeholder="Topic name, then Enter"
            onBlur={() => setNaming(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter") addTopic(event.currentTarget.value);
              else if (event.key === "Escape") setNaming(false);
            }}
            className="mx-2 w-[calc(100%-16px)] rounded border border-hairline bg-inset px-2 py-1 text-[12.5px] text-ink outline-none focus:border-accent"
          />
        ) : (
          <button type="button" onClick={() => setNaming(true)} className={cn(ROW, "text-accent hover:bg-raised/60")}>
            <Plus size={13} /> New topic
          </button>
        )}
      </div>
      {capacity?.warning && <p className="px-3 pt-1 text-[11.5px] leading-snug text-amber-400">{capacity.warning}</p>}
      <div className="mt-3"><Heading>History</Heading></div>
      <div className="px-3">
        <MemoryJournalList rows={memory?.journal ?? null} botName={bot.name} reverting={reverting} onRevert={(row) => void revert(row)} />
      </div>
    </>
  );
}
