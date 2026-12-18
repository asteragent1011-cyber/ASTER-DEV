// The routines that work on the open folder, from ASTER's own scheduler:
// the same records and endpoints as the Routines page, filtered to this
// workspace (src/lib/ide/routines.ts). Run now and pause/resume only;
// writing a routine stays on the Routines page.
import { memo, useMemo, useState } from "react";
import { Loader2, Pause, Play, Repeat2, Zap } from "lucide-react";

import { api, useStore, type Bot, type Group } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { IdeWorkspace } from "@/lib/ide/api";
import { workspaceRoutines } from "@/lib/ide/routines";
import type { Routine, RoutineRun } from "@/lib/routines";
import { scheduleLabel } from "@/lib/schedule-label";
import { latestRoutineRun, routineDateTime, routineNextLabel, routineRunLabel, routineRunTone } from "@/lib/routine-display";
import { errorText } from "./useDocuments";

export const RoutinesPanel = memo(function RoutinesPanel({ workspace, onError }: {
  workspace: IdeWorkspace;
  onError: (message: string) => void;
}) {
  const { state, dispatch } = useStore();
  const [pending, setPending] = useState<string | null>(null);
  const threadId = workspace.assistant?.threadId;
  const routines = useMemo(
    () => workspaceRoutines(state.routines, { root: workspace.root, threadId, bots: state.bots, groups: state.groups }),
    [state.routines, state.bots, state.groups, workspace.root, threadId],
  );

  const run = (routine: Routine) => {
    if (pending) return;
    setPending(routine.id);
    dispatch({
      type: "runRoutine",
      routineId: routine.id,
      onError: (error) => onError(errorText(error)),
      onSettled: () => setPending(null),
    });
  };

  const toggle = async (routine: Routine) => {
    if (pending) return;
    setPending(routine.id);
    try {
      const response = await api(`/api/routines/${routine.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !routine.enabled }) });
      if (response.routine) dispatch({ type: "routinePatched", routine: response.routine });
    } catch (error) {
      onError(errorText(error));
    } finally {
      setPending(null);
    }
  };

  return (
    <RoutinesList
      routines={routines}
      runs={state.routineRuns}
      bots={state.bots}
      groups={state.groups}
      loadState={state.routinesLoadState}
      pending={pending}
      onRun={run}
      onToggle={(routine) => void toggle(routine)}
    />
  );
});

export function RoutinesList({ routines, runs, bots, groups, loadState, pending, onRun, onToggle }: {
  routines: readonly Routine[];
  runs: readonly RoutineRun[];
  bots: readonly Pick<Bot, "id" | "name">[];
  groups: readonly Pick<Group, "id" | "name">[];
  loadState: "loading" | "ready" | "error";
  /** The routine whose run or toggle is on its way. */
  pending: string | null;
  onRun: (routine: Routine) => void;
  onToggle: (routine: Routine) => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">{t("ide.routines.title")}</div>
      {loadState === "error" && <p role="alert" className="mx-3 mb-2 rounded bg-danger/10 px-2 py-1.5 text-[11.5px] text-danger">{t("routines.loadError")}</p>}
      {loadState === "loading" && routines.length === 0 && (
        <p role="status" className="flex items-center gap-2 px-3 text-[12px] text-ink-tertiary"><Loader2 size={13} className="animate-spin" />{t("routines.loading")}</p>
      )}
      {loadState === "ready" && routines.length === 0 && (
        <div className="px-3 text-[12px] leading-snug text-ink-tertiary">
          <Repeat2 size={16} className="mb-1.5 opacity-60" />
          <p>{t("ide.routines.empty")}</p>
        </div>
      )}
      <ul aria-label={t("ide.routines.title")} className="min-h-0 flex-1 overflow-auto pb-4">
        {routines.map((routine) => {
          const latest = latestRoutineRun(routine.id, runs);
          const owner = routine.target === "room-goal"
            ? groups.find((group) => group.id === routine.groupId)?.name
            : bots.find((bot) => bot.id === routine.botId)?.name;
          const busy = pending === routine.id;
          return (
            <li key={routine.id} aria-label={routine.name} className="border-t border-hairline/40 px-3 py-2 text-[12.5px] first:border-t-0">
              <div className="flex items-center gap-1.5">
                <span className={cn("min-w-0 flex-1 truncate font-medium", routine.enabled ? "text-ink" : "text-ink-tertiary")} title={routine.prompt}>{routine.name}</span>
                <button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => onRun(routine)}
                  aria-label={t("ide.routines.runNow", { name: routine.name })}
                  title={t("ide.routines.runNow", { name: routine.name })}
                  className="rounded p-1 text-ink-secondary enabled:hover:bg-raised enabled:hover:text-ink disabled:opacity-40"
                >
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
                </button>
                <button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => onToggle(routine)}
                  aria-label={t(routine.enabled ? "ide.routines.pause" : "ide.routines.resume", { name: routine.name })}
                  title={t(routine.enabled ? "ide.routines.pause" : "ide.routines.resume", { name: routine.name })}
                  className="rounded p-1 text-ink-secondary enabled:hover:bg-raised enabled:hover:text-ink disabled:opacity-40"
                >
                  {routine.enabled ? <Pause size={13} /> : <Play size={13} />}
                </button>
              </div>
              <div className="mt-0.5 truncate text-[11.5px] text-ink-secondary">{owner ? `${owner} · ` : ""}{scheduleLabel(routine.schedule)}</div>
              <div className="mt-0.5 text-[11.5px] text-ink-tertiary">{routineNextLabel(routine)}</div>
              <div className="mt-0.5 text-[11.5px]">
                {latest
                  ? <><span className={routineRunTone(latest)}>{t("routines.latestRun", { status: routineRunLabel(latest) })}</span> <span className="text-ink-tertiary">{routineDateTime(latest.finishedAt ?? latest.startedAt ?? latest.scheduledFor)}</span></>
                  : <span className="text-ink-tertiary">{t("routines.neverRun")}</span>}
              </div>
              {latest?.error && <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-danger">{latest.error}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
