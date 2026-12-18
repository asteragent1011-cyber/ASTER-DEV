// Which of ASTER's routines belong to the folder open in the IDE. Routines
// have no folder of their own: a bot routine runs in a fresh task in the
// bot's folder, a room goal in the room's desk, and both report to a thread.
import type { Routine } from "@/lib/routines";
import type { Bot, Group, GroupTask, Task } from "@/state/store";

export interface RoutineScope {
  root: string;
  /** The thread the IDE's assistant pane is bound to. */
  threadId?: string;
  bots: readonly (Pick<Bot, "id" | "cwd"> & { tasks?: readonly Pick<Task, "threadId" | "cwd">[] })[];
  groups: readonly (Pick<Group, "id" | "threadId" | "cwd" | "pinnedCwd"> & { tasks?: readonly Pick<GroupTask, "threadId" | "pinnedCwd">[] })[];
}

function samePath(path: string | null | undefined, root: string): boolean {
  if (!path) return false;
  const trim = (value: string) => value.length > 1 ? value.replace(/[\\/]+$/, "") : value;
  return trim(path) === trim(root);
}

/** A thread works in the root: a bot task pinned there, or a room thread
 * pinned there (the room's main thread falls back to its desk). */
function threadInRoot(threadId: string, scope: RoutineScope): boolean {
  for (const bot of scope.bots) {
    const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
    if (task) return samePath(task.cwd, scope.root);
  }
  for (const group of scope.groups) {
    if (group.threadId === threadId) return samePath(group.pinnedCwd ?? group.cwd, scope.root);
    const task = group.tasks?.find((candidate) => candidate.threadId === threadId);
    if (task) return samePath(task.pinnedCwd ?? group.cwd, scope.root);
  }
  return false;
}

function targetsRoot(routine: Routine, scope: RoutineScope): boolean {
  if (routine.target === "room-goal") {
    const group = scope.groups.find((candidate) => candidate.id === routine.groupId);
    return Boolean(group && (samePath(group.cwd, scope.root) || samePath(group.pinnedCwd, scope.root)));
  }
  return samePath(scope.bots.find((candidate) => candidate.id === routine.botId)?.cwd, scope.root);
}

export function belongsToWorkspace(routine: Routine, scope: RoutineScope): boolean {
  const threads = [routine.sourceThreadId, routine.resultsThreadId].filter((id): id is string => Boolean(id));
  if (scope.threadId && threads.includes(scope.threadId)) return true;
  return targetsRoot(routine, scope) || threads.some((threadId) => threadInRoot(threadId, scope));
}

/** The workspace's routines, active ones first, soonest next. */
export function workspaceRoutines(routines: readonly Routine[], scope: RoutineScope): Routine[] {
  return routines
    .filter((routine) => belongsToWorkspace(routine, scope))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity) || a.name.localeCompare(b.name));
}
