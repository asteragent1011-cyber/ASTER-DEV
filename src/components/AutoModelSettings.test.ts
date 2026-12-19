import { describe, expect, it } from "vitest";
import type { InstanceInfo } from "@/state/store";
import { engineStatus, moved, notConnectedEngines, readyEngines, speedNote, withStrength } from "./AutoModelSettings";

const haiku = { instanceId: "claude", model: "claude-haiku-4-5", label: "Haiku" };
const opus = { instanceId: "claude", model: "claude-opus-5-5" };

describe("editing the Auto pool", () => {
  it("moves an entry one place", () => {
    expect(moved([haiku, opus], 1, -1)).toEqual([opus, haiku]);
    expect(moved([haiku, opus], 0, 1)).toEqual([opus, haiku]);
  });

  it("edits the strengths that are shown, and hands back to the name when none are left", () => {
    expect(withStrength(haiku, "code")).toEqual({ ...haiku, strengths: ["code", "fast"] });
    expect(withStrength({ ...haiku, strengths: ["code", "fast"] }, "fast")).toEqual({ ...haiku, strengths: ["code"] });
    expect(withStrength({ ...haiku, strengths: ["code"] }, "code")).toEqual(haiku);
  });
});

describe("which engines Auto can use", () => {
  const engine = (instanceId: string, extra: Partial<InstanceInfo> = {}, snapshot: Partial<InstanceInfo["snapshot"]> = {}): InstanceInfo => ({
    instanceId, driverKind: instanceId, displayName: instanceId,
    models: { default: "m", options: [{ id: "m", label: "M" }] },
    ...extra,
    snapshot: { state: "available", authenticated: true, ...snapshot },
  }) as InstanceInfo;

  it("lists only engines that can run a model now, and names the rest", () => {
    const claude = engine("claude");
    const codex = engine("codex", {}, { authenticated: false });
    const gemini = engine("geminiApi", {}, { state: "unavailable", authenticated: undefined });
    const blocked = engine("cursor", { policy: { organizationName: "Org", reason: "off" } });
    expect(readyEngines([claude, codex, gemini, blocked])).toEqual([claude]);
    expect(notConnectedEngines([claude, codex, gemini, blocked])).toEqual([codex, gemini]);
  });

  it("says how each engine is connected, never more than the server knows", () => {
    expect(engineStatus(engine("ollama"))).toBe("Local");
    expect(engineStatus(engine("mistral", { access: "api" }))).toBe("API key");
    expect(engineStatus(engine("claude", {}, { account: { email: "me@example.test", method: "login" } }))).toBe("Signed in as me@example.test");
    expect(engineStatus(engine("kimi"))).toBe("Signed in");
  });
});

describe("a model's speed on its row", () => {
  it("says how quick it was, flags slow ones, and warns about untimed local models", () => {
    expect(speedNote(undefined, false)).toBeNull();
    expect(speedNote(undefined, true)).toMatchObject({ slow: true });
    expect(speedNote(2_400, false)).toEqual({ text: "Starts answering in about 2 s", slow: false });
    expect(speedNote(59_550, true)).toEqual({ text: "Slow: about 60 s before it starts. Auto keeps it off quick messages.", slow: true });
  });
});
