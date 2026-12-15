// Project memory: the rule files every engine on this repository reads
// (AGENTS.md, CLAUDE.md, .aster/MEMORY.md), opened in the editor so a Dev
// Room's bots share one set of conventions. The bound bot's own MEMORY.md
// opens in its settings; the full in-IDE inspector is Phase 2.
import { memo } from "react";
import { Brain, FileText, Plus } from "lucide-react";

import { ideApi } from "@/lib/ide/api";
import { PROJECT_MEMORY_FILES } from "@/lib/ide/workbench";

export const MemoryPanel = memo(function MemoryPanel({
  workspaceId,
  present,
  botName,
  onOpen,
  onOpenBotMemory,
  onCreated,
  onError,
}: {
  workspaceId: string;
  /** which PROJECT_MEMORY_FILES exist, as the workbench last checked */
  present: readonly string[];
  botName?: string;
  onOpen: (path: string) => void;
  onOpenBotMemory?: () => void;
  onCreated: () => void;
  onError: (message: string) => void;
}) {
  const create = async () => {
    try {
      await ideApi.mkdir(workspaceId, ".aster").catch(() => {});
      await ideApi.write(workspaceId, ".aster/MEMORY.md", "# Project memory\n\nDecisions and conventions every bot on this project should follow.\n", null);
      onCreated();
      onOpen(".aster/MEMORY.md");
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Project memory</div>
      <p className="px-3 pb-2 text-[11.5px] leading-snug text-ink-tertiary">Rule files in this repository. Every message sent from the IDE points the bot at the ones present, whatever its engine.</p>
      <div className="space-y-0.5 px-1">
        {PROJECT_MEMORY_FILES.map((path) => {
          const exists = present.includes(path);
          return (
            <button
              key={path}
              type="button"
              disabled={!exists}
              onClick={() => onOpen(path)}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[12.5px] text-ink enabled:hover:bg-raised/60 disabled:text-ink-tertiary"
            >
              <FileText size={13} className="shrink-0" />
              <span className="flex-1 truncate">{path}</span>
              {!exists && <span className="text-[11px]">not present</span>}
            </button>
          );
        })}
        {!present.includes(".aster/MEMORY.md") && (
          <button type="button" onClick={() => void create()} className="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-[12.5px] text-accent hover:bg-raised/60">
            <Plus size={13} /> Create .aster/MEMORY.md
          </button>
        )}
      </div>
      {onOpenBotMemory && (
        <>
          <div className="mt-4 px-3 pb-1 text-[11px] uppercase tracking-wider text-ink-tertiary">Bot memory</div>
          <button type="button" onClick={onOpenBotMemory} className="mx-1 flex items-center gap-2 rounded-sm px-2 py-1 text-left text-[12.5px] text-ink hover:bg-raised/60">
            <Brain size={13} /> {botName ? `${botName}'s MEMORY.md` : "MEMORY.md"}
          </button>
        </>
      )}
    </div>
  );
});
