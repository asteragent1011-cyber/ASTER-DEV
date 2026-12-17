import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => ({ instances: [] as unknown[] }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({ state: { instances: fixture.instances }, refreshInstances: async () => {}, refreshModels: async () => {} }),
}));
const { NoEngines } = await import("./NoEngines");

const missing = (driverKind: string, displayName: string, command: string): InstanceInfo => ({
  instanceId: driverKind, driverKind, displayName, access: "subscription",
  snapshot: { state: "unavailable", reason: "not found" }, models: { default: "m", options: [] },
  install: { command: { darwin: command } },
});

afterEach(() => vi.unstubAllGlobals());

describe("NoEngines", () => {
  it("leads with Claude and Codex and mentions Node only for npm commands", () => {
    vi.stubGlobal("window", { ogb: { platform: "darwin" } });
    fixture.instances = [
      missing("grokAgent", "Grok", "curl grok | bash"),
      missing("codex", "Codex", "curl codex | sh"),
      missing("claudeAgent", "Claude", "curl claude | bash"),
    ];
    const html = renderToStaticMarkup(createElement(NoEngines));
    const order = ["Install Claude", "Install Codex", "Install Grok"].map((title) => html.indexOf(title));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).not.toContain("Node.js");

    fixture.instances = [missing("piAgent", "pi", "npm install -g pi")];
    expect(renderToStaticMarkup(createElement(NoEngines))).toContain("Node.js");
  });
});
