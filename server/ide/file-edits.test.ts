import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { applyFileChange } from "../../shared/ide/file-edits.ts";
import { acpFileEdits, claudeFileEdits, codexFileEdits, codexPatchEdits, patchReplacements, ProposedEdits } from "./file-edits.ts";

const CWD = resolve("/project");
const FILE = join(CWD, "a.ts");
const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });
const folder = () => {
  const made = realpathSync.native(mkdtempSync(join(tmpdir(), "aster-file-edits-")));
  folders.push(made);
  return made;
};

describe("file edits in an approval request", () => {
  it("reads Claude's Write, Edit and MultiEdit", () => {
    expect(claudeFileEdits("Write", { file_path: FILE, content: "x" })).toEqual([{ path: FILE, change: { kind: "write", content: "x" } }]);
    expect(claudeFileEdits("Edit", { file_path: FILE, old_string: "a", new_string: "b", replace_all: true }))
      .toEqual([{ path: FILE, change: { kind: "edit", edits: [{ oldText: "a", newText: "b", all: true }] } }]);
    expect(claudeFileEdits("MultiEdit", { file_path: FILE, edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] })?.[0]?.change)
      .toMatchObject({ kind: "edit", edits: [{ oldText: "a" }, { oldText: "c" }] });
  });

  it("has nothing to say about other tools or malformed input", () => {
    expect(claudeFileEdits("Bash", { command: "rm a.ts" })).toBeUndefined();
    expect(claudeFileEdits("Edit", { file_path: FILE, old_string: "a" })).toBeUndefined();
    expect(claudeFileEdits("MultiEdit", { file_path: FILE, edits: [{ old_string: "a", new_string: "b" }, {}] })).toBeUndefined();
    expect(claudeFileEdits("Write", null)).toBeUndefined();
    expect(claudeFileEdits("Write", { file_path: "a.ts", content: "x" })).toBeUndefined();
    expect(claudeFileEdits("Write", { file_path: FILE, content: "x".repeat(2_000_001) })).toBeUndefined();
  });

  it("reads an ACP agent's diff blocks, relative to its folder", () => {
    expect(acpFileEdits([{ type: "content" }, { type: "diff", path: "a.ts", oldText: "a", newText: "b" }, { type: "diff", path: "new.ts", oldText: null, newText: "n" }], CWD)).toEqual([
      { path: FILE, change: { kind: "edit", edits: [{ oldText: "a", newText: "b" }] } },
      { path: join(CWD, "new.ts"), change: { kind: "write", content: "n" } },
    ]);
    expect(acpFileEdits(undefined, CWD)).toBeUndefined();
  });

  it("reads Codex's changes in both protocol versions", () => {
    const diff = "@@ -1 +1 @@\n-a\n+b\n";
    const edits = [{ oldText: "a\n", newText: "b\n", line: 1 }];
    expect(codexFileEdits([
      { path: FILE, kind: { type: "update", move_path: null }, diff },
      { path: "new.ts", kind: { type: "add" }, diff: "n\n" },
      { path: "old.ts", kind: { type: "delete" }, diff: "o\n" },
    ], CWD)).toEqual([
      { path: FILE, change: { kind: "edit", edits } },
      { path: join(CWD, "new.ts"), change: { kind: "write", content: "n\n" } },
      { path: join(CWD, "old.ts"), change: { kind: "delete" } },
    ]);
    expect(codexPatchEdits({ [FILE]: { update: { unified_diff: diff } }, "new.ts": { add: { content: "n" } } }, CWD))
      .toEqual([{ path: FILE, change: { kind: "edit", edits } }, { path: join(CWD, "new.ts"), change: { kind: "write", content: "n" } }]);
  });

  it("keeps a file whose change it cannot show, instead of hiding it", () => {
    const unknown = { path: FILE, change: { kind: "unknown" } };
    const diff = "@@ -1 +1 @@\n-a\n+b\n";
    expect(codexFileEdits([{ path: FILE, kind: { type: "update" }, diff: "binary" }], CWD)).toEqual([unknown]);
    expect(codexFileEdits([{ path: FILE, kind: { type: "update", move_path: "/elsewhere" }, diff }], CWD)).toEqual([unknown]);
    expect(codexPatchEdits({ [FILE]: { update: { unified_diff: diff, move_path: "/elsewhere" } } }, CWD)).toEqual([unknown]);
    expect(applyFileChange("a\n", { kind: "unknown" })).toBeNull();
  });

  it("ignores what follows the last hunk and refuses a cut one", () => {
    expect(patchReplacements("@@ -1 +1 @@\n-a\n+b\n\nMoved to: c.ts")).toEqual([{ oldText: "a\n", newText: "b\n", line: 1 }]);
    expect(patchReplacements("@@ -1,3 +1,3 @@\n-a\n+b")).toBeNull();
    expect(patchReplacements("not a diff")).toBeNull();
  });

  const rows = Array.from({ length: 40 }, (_, i) => (i % 4 ? `line ${i}` : "same"));
  it.each([
    { name: "several hunks among repeated lines", before: rows.join("\n"), after: rows.map((row, i) => (i === 8 || i === 32 ? "changed" : row)).filter((_, i) => i !== 20).join("\n") },
    { name: "an insertion at the top", before: "a\nb\n", after: "new\na\nb\n" },
    { name: "a last line without a newline", before: "a\nb", after: "a\nb\nc" },
    { name: "a newline added at the end", before: "a\nb", after: "a\nb\n" },
    { name: "everything removed", before: "a\nb\n", after: "" },
    { name: "a file filled from empty", before: "", after: "a\n" },
  ])("rebuilds what git's diff describes: $name", ({ before, after }) => {
    const dir = folder();
    writeFileSync(join(dir, "before"), before);
    writeFileSync(join(dir, "after"), after);
    for (const context of ["-U3", "-U0"]) {
      let diff = "";
      try { execFileSync("git", ["diff", "--no-index", context, "before", "after"], { cwd: dir, encoding: "utf8" }); } catch (error) { diff = (error as { stdout: string }).stdout; }
      const edits = patchReplacements(diff);
      expect(applyFileChange(readFileSync(join(dir, "before"), "utf8"), { kind: "edit", edits: edits! })?.after).toBe(after);
    }
  });
});

describe("ProposedEdits", () => {
  it("gives a workspace its own files only, until the request is answered", () => {
    const dir = folder();
    const root = join(dir, "project");
    mkdirSync(root);
    writeFileSync(join(dir, "secret.txt"), "s");
    symlinkSync(join(dir, "secret.txt"), join(root, "link.txt"));
    const write = { kind: "write" as const, content: "x" };
    const open = new ProposedEdits();
    open.set("t", "r", [
      { path: join(root, "src", "new.ts"), change: write },
      { path: join(dir, "secret.txt"), change: write },
      { path: join(root, "link.txt"), change: write },
    ]);
    expect(open.inside(root, "t", "r")).toEqual({ files: [{ path: "src/new.ts", change: write }], outside: 2 });
    expect(open.inside(root, "other", "r")).toEqual({ files: [], outside: 0 });
    open.settle("t", "r");
    expect(open.inside(root, "t", "r").files).toEqual([]);
    open.set("t", "r2", [{ path: join(root, "a"), change: write }]);
    open.settleThread("t");
    expect(open.inside(root, "t", "r2").files).toEqual([]);
  });
});
