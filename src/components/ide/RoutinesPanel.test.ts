import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Routine, RoutineRun } from "@/lib/routines";
import { RoutinesList } from "./RoutinesPanel";

const routine: Routine = {
  id: "nightly", name: "Nightly checks", prompt: "run tests, review diff, write notes to MEMORY.md", target: "bot", botId: "coder", runOn: "maus", enabled: true,
  schedule: { type: "daily", time: "02:00", weekdays: [] }, durationMinutes: 30, nextRunAt: 3_600_000, createdAt: 1, updatedAt: 1,
};
const run: RoutineRun = { id: "run", routineId: "nightly", routineName: "Nightly checks", target: "bot", botId: "coder", runOn: "maus", scheduledFor: 100, createdAt: 100, status: "failed", manual: false, error: "3 tests failed" };

type Props = Parameters<typeof RoutinesList>[0];
const props = (patch: Partial<Props> = {}): Props => ({
  routines: [routine], runs: [run], bots: [{ id: "coder", name: "Koda" }], groups: [], loadState: "ready", pending: null, onRun: vi.fn(), onToggle: vi.fn(), ...patch,
});
const markup = (patch: Partial<Props> = {}) => renderToStaticMarkup(createElement(RoutinesList, props(patch)));

function buttons(root: ReactNode): Array<{ props: Record<string, unknown> }> {
  if (Array.isArray(root)) return root.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(root)) return [];
  return [...(root.type === "button" ? [root as { props: Record<string, unknown> }] : []), ...buttons(root.props.children)];
}

describe("RoutinesList", () => {
  it("shows a routine's owner, schedule, next run and latest result", () => {
    const html = markup();
    expect(html).toContain("Nightly checks");
    expect(html).toContain("Koda · ");
    expect(html).toContain("Next ");
    expect(html).toContain("Latest: Failed");
    expect(html).toContain("3 tests failed");
    expect(html).toContain('aria-label="Run Nightly checks now"');
    expect(html).toContain('aria-label="Pause Nightly checks"');
    expect(markup({ routines: [{ ...routine, enabled: false }], runs: [] })).toContain('aria-label="Resume Nightly checks"');
    expect(markup({ runs: [] })).toContain("Not run yet");
  });

  it("names the room for a room goal", () => {
    expect(markup({ routines: [{ ...routine, target: "room-goal", groupId: "team" }], groups: [{ id: "team", name: "Dev team" }] })).toContain("Dev team · ");
  });

  it("separates loading, failure and empty", () => {
    expect(markup({ routines: [], loadState: "loading" })).toContain("Loading routines…");
    expect(markup({ routines: [], loadState: "loading" })).not.toContain("No routines work on this folder");
    expect(markup({ routines: [], loadState: "error" })).toContain('role="alert"');
    expect(markup({ routines: [], loadState: "error" })).not.toContain("No routines work on this folder");
    expect(markup({ routines: [] })).toContain("No routines work on this folder");
    // a failed refresh keeps what is already listed
    expect(markup({ loadState: "error" })).toContain("Nightly checks");
  });

  it("runs and toggles through its callbacks, one at a time", () => {
    const onRun = vi.fn();
    const onToggle = vi.fn();
    const [runButton, toggleButton] = buttons(RoutinesList(props({ onRun, onToggle })));
    (runButton!.props.onClick as () => void)();
    (toggleButton!.props.onClick as () => void)();
    expect(onRun).toHaveBeenCalledWith(routine);
    expect(onToggle).toHaveBeenCalledWith(routine);
    expect(buttons(RoutinesList(props({ pending: "other" }))).every((button) => button.props.disabled === true)).toBe(true);
  });
});
