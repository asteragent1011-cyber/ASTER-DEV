import type * as ReactModule from "react";
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Routine } from "@/lib/routines";

const routine: Routine = {
  id: "nightly", name: "Nightly checks", prompt: "run tests", target: "bot", botId: "coder", runOn: "maus", enabled: true,
  schedule: { type: "daily", time: "02:00", weekdays: [] }, durationMinutes: 30, nextRunAt: null, createdAt: 1, updatedAt: 1,
};
const fixture = vi.hoisted(() => ({
  api: vi.fn(),
  dispatch: vi.fn(),
  setPending: vi.fn(),
  state: {} as Record<string, unknown>,
}));
vi.mock("@/state/store", () => ({ api: fixture.api, useStore: () => ({ state: fixture.state, dispatch: fixture.dispatch }) }));
// Call the panel as a function: no DOM, the state setter is a probe.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof ReactModule>(),
  useState: (value: unknown) => [value, fixture.setPending],
  useMemo: (make: () => unknown) => make(),
}));
import { RoutinesPanel } from "./RoutinesPanel";

type ListProps = { routines: Routine[]; onRun: (routine: Routine) => void; onToggle: (routine: Routine) => void };
function list(onError = vi.fn()): ListProps {
  const render = (RoutinesPanel as unknown as { type: (props: unknown) => ReactElement }).type;
  const element = render({ workspace: { id: "w", root: "/p/app", name: "app", createdAt: 1, lastOpenedAt: 1 }, onError });
  if (!isValidElement(element)) throw new Error("no list");
  return element.props as ListProps;
}

beforeEach(() => {
  vi.clearAllMocks();
  fixture.state = {
    routines: [routine, { ...routine, id: "foreign", botId: "away" }],
    routineRuns: [], routinesLoadState: "ready", groups: [],
    bots: [{ id: "coder", name: "Koda", cwd: "/p/app" }, { id: "away", name: "Away", cwd: "/p/other" }],
  };
});

describe("RoutinesPanel", () => {
  it("lists only the open folder's routines", () => {
    expect(list().routines.map((entry) => entry.id)).toEqual(["nightly"]);
  });

  it("runs a routine through the store's run action", () => {
    list().onRun(routine);
    expect(fixture.setPending).toHaveBeenCalledWith("nightly");
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "runRoutine", routineId: "nightly" }));
  });

  it("pauses through the routines PATCH endpoint and applies the answer", async () => {
    const paused = { ...routine, enabled: false };
    fixture.api.mockResolvedValue({ routine: paused });
    list().onToggle(routine);
    await vi.waitFor(() => expect(fixture.setPending).toHaveBeenLastCalledWith(null));
    expect(fixture.api).toHaveBeenCalledWith("/api/routines/nightly", { method: "PATCH", body: JSON.stringify({ enabled: false }) });
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "routinePatched", routine: paused });
  });

  it("reports a refused toggle", async () => {
    fixture.api.mockRejectedValue(new Error("no such routine"));
    const onError = vi.fn();
    list(onError).onToggle(routine);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith("no such routine"));
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });
});
