import { describe, expect, it } from "vitest";

import type { TurnDigest } from "../../../shared/digest";
import { digestPaths, isUndoPoint, restoreSteps, timelineRevision } from "./timeline";

const digest: TurnDigest = { turnId: "t", botId: "b", threadId: "th", at: 1, durationMs: 1, tools: [], memory: [], reply: "", hookCoverage: "none" };

describe("checkpoint timeline helpers", () => {
  it("says what a restore does to each file, the reverse of what changed since", () => {
    expect(restoreSteps([
      { path: "a.ts", status: "changed" },
      { path: "b.ts", status: "added" },
      { path: "c.ts", status: "deleted" },
    ])).toEqual([
      { path: "a.ts", effect: "reverted" },
      { path: "b.ts", effect: "removed" },
      { path: "c.ts", effect: "brought back" },
    ]);
  });

  it("tells a restore's undo point from a turn that started at one", () => {
    const entry = { hash: "h", at: 1, label: "before restore", botId: "b", turns: [] };
    expect(isUndoPoint(entry)).toBe(true);
    expect(isUndoPoint({ ...entry, label: "turn 1234" })).toBe(false);
    expect(isUndoPoint({ ...entry, turns: [{ threadId: "th", turnId: "t", at: 2, reply: "" }] })).toBe(false);
  });

  it("changes when a turn settles and again when its files are known", () => {
    const settled = { id: "m1", digest };
    const compared = { id: "m1", digest: { ...digest, files: { changed: ["a"], added: ["b"], deleted: [] } } };
    const revisions = [timelineRevision(true, []), timelineRevision(false, []), timelineRevision(false, [settled]), timelineRevision(false, [compared, { id: "m2" }])];
    expect(new Set(revisions).size).toBe(4);
    expect(digestPaths(compared.digest.files)).toEqual(["a", "b"]);
    expect(digestPaths(undefined)).toEqual([]);
  });
});
