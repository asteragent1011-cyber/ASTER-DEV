import { describe, expect, it } from "vitest";

import { applyFileChange } from "./file-edits.ts";

const edit = (oldText: string, newText: string, extra = {}) => ({ kind: "edit" as const, edits: [{ oldText, newText, ...extra }] });

describe("applyFileChange", () => {
  it("shows a new file, a rewrite and a deletion", () => {
    expect(applyFileChange(null, { kind: "write", content: "a\n" })).toEqual({ before: "", after: "a\n" });
    expect(applyFileChange("old\n", { kind: "write", content: "new\n" })).toEqual({ before: "old\n", after: "new\n" });
    expect(applyFileChange("old\n", { kind: "delete" })).toEqual({ before: "old\n", after: "" });
    expect(applyFileChange(null, edit("", "made\n"))).toEqual({ before: "", after: "made\n" });
  });

  it("makes edits in order, each on the result of the last", () => {
    expect(applyFileChange("a b", { kind: "edit", edits: [{ oldText: "a", newText: "c" }, { oldText: "c b", newText: "done" }] })?.after).toBe("done");
  });

  it("takes replacement text literally", () => {
    expect(applyFileChange("price", edit("price", "$& $1 $$"))?.after).toBe("$& $1 $$");
  });

  it("gives up rather than guess when the text is missing or not unique", () => {
    expect(applyFileChange("a", edit("b", "c"))).toBeNull();
    expect(applyFileChange("a a", edit("a", "c"))).toBeNull();
    expect(applyFileChange("a a", edit("a", "c", { all: true }))?.after).toBe("c c");
    expect(applyFileChange("text", edit("", "c"))).toBeNull();
  });

  it("uses a hunk's line to pick among repeated text, else a unique match", () => {
    expect(applyFileChange("x\nx\nx\n", edit("x\n", "y\n", { line: 2 }))?.after).toBe("x\ny\nx\n");
    expect(applyFileChange("a\nb\n", edit("", "new\n", { line: 2 }))?.after).toBe("a\nnew\nb\n");
    expect(applyFileChange("top\na\n", edit("a\n", "b\n", { line: 1 }))?.after).toBe("top\nb\n");
  });

  it("matches a file with Windows line ends", () => {
    expect(applyFileChange("a\r\nb\r\n", edit("a\nb", "c"))).toEqual({ before: "a\nb\n", after: "c\n" });
  });
});
