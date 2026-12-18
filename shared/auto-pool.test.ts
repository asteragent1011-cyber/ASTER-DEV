import { describe, expect, it } from "vitest";
import { inAutoPool, modelStrengths } from "./auto-pool.ts";

describe("modelStrengths", () => {
  it.each([
    ["claude-haiku-5-5", ["fast"]],
    ["claude-sonnet-5-5", ["code", "general"]],
    ["claude-opus-5-5", ["reasoning", "code"]],
    ["gemini-3.8-flash", ["fast"]],
    ["gemini-3.1-pro", ["reasoning", "code"]],
    ["gpt-5.2-codex-mini", ["code", "fast"]],
    ["qwen3:8b", ["fast"]],
    // "mini" inside a longer word says nothing about size
    ["gemini-4-neon", ["general"]],
    ["minimax-m3", ["general"]],
  ])("reads %s as %j", (model, strengths) => {
    expect(modelStrengths({ model })).toEqual(strengths);
  });

  it("takes the person's own choice over the name", () => {
    expect(modelStrengths({ model: "claude-haiku-5-5", strengths: ["reasoning"] })).toEqual(["reasoning"]);
    expect(modelStrengths({ model: "claude-haiku-5-5", strengths: [] })).toEqual(["fast"]);
  });
});

it("matches a pool entry on engine and model together", () => {
  const pool = { enabledModels: [{ instanceId: "claude", model: "a" }], strategy: "smart" as const };
  expect(inAutoPool(pool, { instanceId: "claude", model: "a" })).toBe(true);
  expect(inAutoPool(pool, { instanceId: "claude-2", model: "a" })).toBe(false);
  expect(inAutoPool(pool, { instanceId: "claude", model: "b" })).toBe(false);
});
