import { createElement, type EffectCallback } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => ({ values: [] as unknown[], index: 0, effects: [] as EffectCallback[] }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = typeof initial === "function" ? initial() : initial;
    return [fixture.values[index], (next: unknown) => {
      fixture.values[index] = typeof next === "function" ? next(fixture.values[index]) : next;
    }];
  },
  useRef: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = { current: initial };
    return fixture.values[index];
  },
  useEffect: (effect: EffectCallback) => {
    fixture.effects.push(effect);
  },
}));
const store = vi.hoisted(() => ({ instances: [] as unknown[], dispatch: vi.fn(), api: vi.fn() }));
vi.mock("@/state/store", () => ({ api: store.api, useStore: () => ({ state: { instances: store.instances }, dispatch: store.dispatch }) }));
import { EnginesBeat } from "./EnginesBeat";

const personal = (instanceId: string, ready: boolean): InstanceInfo => ({
  instanceId, driverKind: "claudeAgent", displayName: instanceId, install: { docsUrl: "https://example.test" },
  snapshot: { state: ready ? "available" : "unavailable", authenticated: ready },
  models: { default: "m", options: [] },
});
const props = { onNext: vi.fn(), onSkip: vi.fn(), setMascot: vi.fn(), bump: vi.fn() };

function render() {
  fixture.index = 0;
  fixture.effects = [];
  return renderToStaticMarkup(createElement(EnginesBeat, props));
}

beforeEach(() => {
  fixture.values = [];
  store.dispatch.mockReset();
  store.instances = [personal("claude", false), personal("codex", false)];
  vi.stubGlobal("window", {});
  setLocale("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the engines beat", () => {
  it("counts what is ready and what is left to set up", () => {
    store.instances = [personal("claude", true), personal("codex", false)];
    const html = render();
    expect(html).toContain("1 ready");
    expect(html).toContain("1 to set up");
    expect(html).not.toContain("Everything is ready");
  });

  it("is proud once every engine is ready", () => {
    store.instances = [personal("claude", true)];
    store.api.mockResolvedValue({ instances: store.instances });
    expect(render()).toContain("Everything is ready");
    for (const effect of fixture.effects) effect();
    expect(props.setMascot).toHaveBeenLastCalledWith("proud");
  });
});
