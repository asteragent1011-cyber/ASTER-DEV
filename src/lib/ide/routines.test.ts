import { describe, expect, it } from "vitest";

import type { Routine } from "@/lib/routines";
import { belongsToWorkspace, workspaceRoutines, type RoutineScope } from "./routines";

const routine = (patch: Partial<Routine>): Routine => ({
  id: "r", name: "Nightly", prompt: "run tests", target: "bot", botId: "other", runOn: "maus", enabled: true,
  schedule: { type: "daily", time: "02:00", weekdays: [] }, durationMinutes: 30, nextRunAt: null, createdAt: 1, updatedAt: 1, ...patch,
});

const scope: RoutineScope = {
  root: "/p/app",
  threadId: "bound",
  bots: [
    { id: "coder", cwd: "/p/app/" },
    { id: "other", cwd: "/p/elsewhere", tasks: [{ threadId: "pinned", cwd: "/p/app" }, { threadId: "away", cwd: "/p/elsewhere" }] },
  ],
  groups: [
    { id: "desk", threadId: "desk-main", cwd: "/p/app" },
    { id: "room", threadId: "room-main", pinnedCwd: "/p/app", tasks: [{ threadId: "room-task", pinnedCwd: "/p/app" }] },
    { id: "far", threadId: "far-main", cwd: "/p/elsewhere" },
  ],
};

describe("belongsToWorkspace", () => {
  it("takes routines that report to the bound thread", () => {
    expect(belongsToWorkspace(routine({ sourceThreadId: "bound" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ resultsThreadId: "bound" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({}), { ...scope, threadId: undefined })).toBe(false);
  });

  it("takes a bot routine whose bot works in the folder, trailing slash or not", () => {
    expect(belongsToWorkspace(routine({ botId: "coder" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ botId: "other" }), scope)).toBe(false);
    expect(belongsToWorkspace(routine({ botId: "gone" }), scope)).toBe(false);
  });

  it("takes a room goal whose room's desk or pinned folder is the folder", () => {
    expect(belongsToWorkspace(routine({ target: "room-goal", groupId: "desk" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ target: "room-goal", groupId: "room" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ target: "room-goal", groupId: "far" }), scope)).toBe(false);
    // the coordinator's own folder does not count for a room goal
    expect(belongsToWorkspace(routine({ target: "room-goal", groupId: "far", botId: "coder" }), scope)).toBe(false);
  });

  it("takes routines whose threads are pinned to the folder", () => {
    expect(belongsToWorkspace(routine({ resultsThreadId: "pinned" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ sourceThreadId: "room-task" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ sourceThreadId: "room-main" }), scope)).toBe(true);
    expect(belongsToWorkspace(routine({ sourceThreadId: "away" }), scope)).toBe(false);
    expect(belongsToWorkspace(routine({ sourceThreadId: "far-main" }), scope)).toBe(false);
    expect(belongsToWorkspace(routine({ sourceThreadId: "unknown" }), scope)).toBe(false);
  });

  it("does not match a folder that only shares a prefix", () => {
    expect(belongsToWorkspace(routine({ botId: "coder" }), { ...scope, root: "/p/ap" })).toBe(false);
    expect(belongsToWorkspace(routine({ botId: "coder" }), { ...scope, root: "/p/app-2" })).toBe(false);
  });
});

describe("workspaceRoutines", () => {
  it("keeps the workspace's routines, active first and soonest next", () => {
    const list = workspaceRoutines([
      routine({ id: "paused", name: "A", botId: "coder", enabled: false }),
      routine({ id: "later", name: "B", botId: "coder", nextRunAt: 200 }),
      routine({ id: "foreign", name: "C" }),
      routine({ id: "soon", name: "D", resultsThreadId: "bound", nextRunAt: 100 }),
    ], scope);
    expect(list.map((entry) => entry.id)).toEqual(["soon", "later", "paused"]);
  });
});
