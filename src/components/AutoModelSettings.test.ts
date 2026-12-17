import { describe, expect, it } from "vitest";
import { moved, withStrength } from "./AutoModelSettings";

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
