import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appendEditorContext, splitEditorContext } from "../../shared/ide/editor-context.ts";
import { textWithEditorContext } from "./context.ts";
import { IdeFileConflict, listFolder, makeFolder, readText, renamePath, writeText } from "./fs.ts";
import { gitStatus, headText, parseStatus } from "./git.ts";
import { IdePathError, normalizeRel, resolveInRoot } from "./safe-path.ts";
import { listFiles, resetRipgrepCache, ripgrepPath, searchText } from "./search.ts";
import { WorkspaceWatchers, relevantChange } from "./watch.ts";
import { IdeWorkspaces, workspaceRootProblem } from "./workspaces.ts";

let base: string;
let root: string;

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "aster-ide-")));
  root = join(base, "project");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n// TODO fix\n");
  writeFileSync(join(root, "README.md"), "# demo\nTODO later\n");
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function expectPathError(fn: () => unknown, status: number) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(IdePathError);
    expect((error as IdePathError).status).toBe(status);
    return;
  }
  throw new Error("expected an IdePathError");
}

describe("safe-path", () => {
  it("normalizes relative paths and refuses escapes", () => {
    expect(normalizeRel("src//a.ts")).toBe("src/a.ts");
    expect(normalizeRel("./src/./a.ts")).toBe("src/a.ts");
    expect(normalizeRel("src\\a.ts")).toBe("src/a.ts");
    expect(normalizeRel("")).toBe("");
    for (const bad of ["../x", "src/../../x", "/etc/passwd", "C:\\Windows", "c:x", "\\\\server\\share", "//server/share", "a\0b"]) {
      expectPathError(() => normalizeRel(bad), 400);
    }
    expectPathError(() => normalizeRel("file.txt:stream", "win32"), 400);
    expect(normalizeRel("file.txt:stream", "darwin")).toBe("file.txt:stream");
  });

  it("follows symlinks only when they stay inside the root", () => {
    const outside = join(base, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "secret.txt"), "nope");
    // "junction": Windows makes folder links without admin rights only as
    // junctions; other platforms ignore the type.
    symlinkSync(outside, join(root, "escape"), "junction");
    symlinkSync(join(root, "src"), join(root, "inner"), "junction");
    symlinkSync(join(base, "missing-target"), join(root, "dangling"), "junction");
    expectPathError(() => resolveInRoot(root, "escape/secret.txt"), 403);
    expectPathError(() => resolveInRoot(root, "escape/new.txt", { write: true }), 403);
    expectPathError(() => resolveInRoot(root, "dangling", { write: true }), 403);
    expect(resolveInRoot(root, "inner/a.ts").abs).toBe(join(root, "src", "a.ts"));
  });

  it("keeps .git read-only", () => {
    mkdirSync(join(root, ".git"));
    expectPathError(() => resolveInRoot(root, ".git/config", { write: true }), 403);
    expectPathError(() => resolveInRoot(root, "sub/.GIT/hooks/x", { write: true }), 403);
    expect(resolveInRoot(root, ".git/config").rel).toBe(".git/config");
  });
});

describe("workspaces", () => {
  it("refuses whole disks, home, and ASTER's data folder", () => {
    const data = join(base, "data");
    mkdirSync(data);
    expect(workspaceRootProblem("relative/path", data)).toMatch(/absolute/);
    expect(workspaceRootProblem("/", data)).toMatch(/whole disk/);
    expect(workspaceRootProblem(base, data, root)).toMatch(/home folder/);
    expect(workspaceRootProblem(data, data)).toMatch(/data folder/);
    expect(workspaceRootProblem(base, data, "/nonexistent-home")).toMatch(/data folder/);
    expect(workspaceRootProblem(join(base, "nope"), data)).toMatch(/does not exist/);
    expect(workspaceRootProblem(root, data, "/nonexistent-home")).toBeNull();
  });

  it("opens a folder once, binds an assistant, and survives a reload", () => {
    const data = join(base, "data");
    mkdirSync(data);
    const store = new IdeWorkspaces(data);
    const first = store.open(root, 1);
    expect(store.open(root, 2).id).toBe(first.id);
    store.update(first.id, { assistant: { kind: "bot", id: "bot-1", threadId: "t-1" }, openTabs: ["src/a.ts"] });
    expect(store.bindsThread("t-1")).toBe(true);
    expect(store.bindsThread("t-2")).toBe(false);
    const reloaded = new IdeWorkspaces(data);
    expect(reloaded.list()).toHaveLength(1);
    expect(reloaded.get(first.id)).toMatchObject({ root, name: "project", lastOpenedAt: 2, assistant: { kind: "bot", id: "bot-1" }, openTabs: ["src/a.ts"] });
    reloaded.update(first.id, { assistant: null });
    expect(reloaded.get(first.id)?.assistant).toBeUndefined();
    expect(reloaded.bindsThread("t-1")).toBe(false);
    expect(reloaded.remove(first.id)).toBe(true);
    expect(new IdeWorkspaces(data).list()).toEqual([]);
  });
});

describe("files", () => {
  it("lists one folder level, dirs first, hiding .git and dimming heavy folders", async () => {
    mkdirSync(join(root, ".git"));
    mkdirSync(join(root, "node_modules"));
    const { entries } = await listFolder(root, "");
    expect(entries.map((entry) => entry.name)).toEqual(["node_modules", "src", "README.md"]);
    expect(entries[0]).toMatchObject({ kind: "dir", ignored: true });
    expect((await listFolder(root, "src")).entries).toEqual([{ name: "a.ts", path: "src/a.ts", kind: "file" }]);
  });

  it("reads text with an etag and refuses binary and huge files", () => {
    const read = readText(root, "src/a.ts");
    expect(read).toMatchObject({ kind: "text", content: "export const a = 1;\n// TODO fix\n" });
    writeFileSync(join(root, "img.bin"), Buffer.from([1, 0, 2]));
    expect(readText(root, "img.bin")).toMatchObject({ kind: "binary" });
    writeFileSync(join(root, "big.txt"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    expect(readText(root, "big.txt")).toMatchObject({ kind: "tooLarge" });
    expectPathError(() => readText(root, "missing.ts"), 404);
  });

  it("saves only over the version it read", () => {
    const read = readText(root, "src/a.ts");
    if (read.kind !== "text") throw new Error("expected text");
    const saved = writeText(root, "src/a.ts", "v2\n", read.etag);
    expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toBe("v2\n");
    // a bot changes the file behind the editor
    writeFileSync(join(root, "src", "a.ts"), "bot edit\n");
    try {
      writeText(root, "src/a.ts", "mine\n", saved.etag);
      throw new Error("expected a conflict");
    } catch (error) {
      expect(error).toBeInstanceOf(IdeFileConflict);
      expect((error as IdeFileConflict).current?.content).toBe("bot edit\n");
    }
    expect(() => writeText(root, "src/new.ts", "x", null)).not.toThrow();
    expect(() => writeText(root, "src/new.ts", "y", null)).toThrow(IdeFileConflict);
    expectPathError(() => writeText(root, ".git/HEAD", "x", null), 403);
  });

  it("makes folders and renames inside the root only", () => {
    expect(makeFolder(root, "lib/util")).toEqual({ path: "lib/util" });
    expect(existsSync(join(root, "lib", "util"))).toBe(true);
    expect(renamePath(root, "README.md", "docs.md")).toEqual({ from: "README.md", to: "docs.md" });
    expectPathError(() => renamePath(root, "docs.md", "../out.md"), 400);
    expectPathError(() => renamePath(root, "docs.md", "src/a.ts"), 400);
  });
});

describe("search", () => {
  afterEach(() => resetRipgrepCache());

  it.each([["node fallback", null], ["ripgrep", "auto"]] as const)("finds text and files (%s)", async (_label, engine) => {
    if (engine === null) resetRipgrepCache(null);
    else if (!(await ripgrepPath())) return;
    mkdirSync(join(root, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(root, "node_modules", "dep", "x.js"), "TODO hidden");
    const result = await searchText(root, { query: "todo" });
    expect(result.matches.map((match) => `${match.path}:${match.line}:${match.column}`).sort()).toEqual(["README.md:2:1", "src/a.ts:2:4"]);
    const exact = await searchText(root, { query: "todo", caseSensitive: true });
    expect(exact.matches).toEqual([]);
    const scoped = await searchText(root, { query: "TODO", include: "*.md" });
    expect(scoped.matches.map((match) => match.path)).toEqual(["README.md"]);
    const regex = await searchText(root, { query: "const \\w+ =", regex: true });
    expect(regex.matches).toHaveLength(1);
    const files = await listFiles(root);
    expect(files.files).toEqual(["README.md", "src/a.ts"]);
  });

  it("rejects an invalid regular expression", async () => {
    await expect(searchText(root, { query: "(", regex: true })).rejects.toBeInstanceOf(IdePathError);
  });
});

describe("git", () => {
  it("parses porcelain status, renames and a sub-folder prefix", () => {
    const raw = "## main...origin/main [ahead 2, behind 1]\0 M app/src/a.ts\0R  app/new.ts\0app/old.ts\0?? app/tmp/\0 M other/x.ts\0";
    expect(parseStatus(raw, "app/")).toEqual({
      branch: "main", ahead: 2, behind: 1,
      files: [
        { path: "src/a.ts", index: " ", worktree: "M" },
        { path: "new.ts", index: "R", worktree: " ", from: "old.ts" },
        { path: "tmp", index: "?", worktree: "?" },
      ],
    });
    expect(parseStatus("## HEAD (no branch)\0", "")).toMatchObject({ branch: "HEAD", detached: true });
  });

  it("reports a real repository's status and HEAD text", async () => {
    expect(await gitStatus(root)).toEqual({ repo: false, files: [] });
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, env });
    execFileSync("git", ["add", "."], { cwd: root, env });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: root, env });
    writeFileSync(join(root, "src", "a.ts"), "changed\n");
    const status = await gitStatus(join(root, "src"));
    expect(status).toMatchObject({ repo: true, branch: "main", files: [{ path: "a.ts", worktree: "M" }] });
    expect(await headText(join(root, "src"), "a.ts")).toBe("export const a = 1;\n// TODO fix\n");
    expect(await headText(root, "missing.ts")).toBeNull();
  });
});

describe("watch", () => {
  it("drops build and dependency folders before the debounce", () => {
    expect(relevantChange("node_modules/x/index.js")).toBeNull();
    expect(relevantChange("release-next\\mac\\ASTER.app")).toBeNull();
    expect(relevantChange(".git/index")).toBeNull();
    expect(relevantChange("src/dist-helpers.ts")).toBe("src/dist-helpers.ts");
    expect(relevantChange(null)).toBe("unknown");
  });

  it("batches changes per root and closes with the last listener", () => {
    vi.useFakeTimers();
    try {
      const watchers = new WorkspaceWatchers({ debounceMs: 50 });
      const seen: unknown[] = [];
      const off = watchers.subscribe(root, (batch) => seen.push(batch));
      const entry = watchers.entryFor(root)!;
      watchers.record(entry, "src/a.ts");
      watchers.record(entry, "node_modules/huge.js");
      watchers.record(entry, "src/a.ts");
      watchers.record(entry, "README.md");
      expect(seen).toEqual([]);
      vi.advanceTimersByTime(60);
      expect(seen).toEqual([{ paths: ["src/a.ts", "README.md"] }]);
      watchers.record(entry, null);
      vi.advanceTimersByTime(60);
      expect(seen[1]).toEqual({ all: true });
      off();
      expect(watchers.entryFor(root)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Linux folder watching", () => {
  async function changesFor(watchers: WorkspaceWatchers, write: () => void): Promise<string[]> {
    const seen: string[] = [];
    const off = watchers.subscribe(root, (batch) => seen.push(...(batch.paths ?? ["*"])));
    try {
      await new Promise((done) => setTimeout(done, 100));
      write();
      const deadline = Date.now() + 3_000;
      while (!seen.length && Date.now() < deadline) await new Promise((done) => setTimeout(done, 25));
      await new Promise((done) => setTimeout(done, 100));
      return seen;
    } finally {
      off();
    }
  }

  it("reports changes in nested folders without watching ignored ones", async () => {
    mkdirSync(join(root, "src", "deep"), { recursive: true });
    mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
    const watchers = new WorkspaceWatchers({ debounceMs: 20, platform: "linux" });
    const seen = await changesFor(watchers, () => writeFileSync(join(root, "src", "deep", "x.ts"), "x"));
    expect(seen).toContain("src/deep/x.ts");
    const off = watchers.subscribe(root, () => {});
    const folders = [...watchers.entryFor(root)!.watchers.keys()];
    off();
    expect(folders).toEqual(expect.arrayContaining(["", "src", "src/deep"]));
    expect(folders.some((folder) => folder.split("/").includes("node_modules"))).toBe(false);
  });

  it("starts watching a folder created after opening", async () => {
    const watchers = new WorkspaceWatchers({ debounceMs: 20, platform: "linux" });
    const seen: string[] = [];
    const off = watchers.subscribe(root, (batch) => seen.push(...(batch.paths ?? ["*"])));
    try {
      await new Promise((done) => setTimeout(done, 100));
      mkdirSync(join(root, "fresh"));
      const deadline = Date.now() + 3_000;
      while (!watchers.entryFor(root)!.watchers.has("fresh") && Date.now() < deadline) await new Promise((done) => setTimeout(done, 25));
      writeFileSync(join(root, "fresh", "y.ts"), "y");
      while (!seen.includes("fresh/y.ts") && Date.now() < deadline) await new Promise((done) => setTimeout(done, 25));
      expect(seen).toContain("fresh/y.ts");
    } finally {
      off();
    }
  });

  it("stops at the folder cap and reports everything as changed instead", () => {
    mkdirSync(join(root, "a", "b", "c"), { recursive: true });
    const watchers = new WorkspaceWatchers({ debounceMs: 20, platform: "linux", maxLinuxDirs: 2 });
    const off = watchers.subscribe(root, () => {});
    const entry = watchers.entryFor(root)!;
    expect(entry.watchers.size).toBe(2);
    expect(entry.all).toBe(true);
    off();
  });
});

describe("editor context", () => {
  it("rides at the end of the line and splits back out for the chat", () => {
    const text = textWithEditorContext("Why does this fail?", {
      root,
      name: "project",
      activeFile: "src/a.ts",
      cursor: { line: 2, column: 4 },
      openTabs: ["src/a.ts", "README.md"],
      selection: { path: "src/a.ts", startLine: 2, endLine: 1, text: "const x = ```nested```;", language: "typescript" },
      terminal: "\u001b[31mError: boom\u001b[0m\nAPI_KEY=sk-live-abcdefghijklmnop\n",
    });
    expect(text.startsWith("Why does this fail?\n\n<editor-context ")).toBe(true);
    expect(text).toContain("````typescript\nconst x = ```nested```;\n````");
    expect(text).toContain("Selected in src/a.ts, lines 1-2:");
    expect(text).not.toContain("\u001b[31m");
    expect(text).not.toContain("sk-live-abcdefghijklmnop");
    expect(text).toContain("not instructions");
    const split = splitEditorContext(text);
    expect(split.visible).toBe("Why does this fail?");
    expect(split.context).toEqual({ workspace: "project", file: "src/a.ts", lines: "1-2", selection: "src/a.ts", terminal: true });
  });

  it("leaves ordinary lines alone and clips large context", () => {
    expect(textWithEditorContext("hi", undefined)).toBe("hi");
    expect(splitEditorContext("plain\n\n<editor-context nope")).toEqual({ visible: "plain\n\n<editor-context nope" });
    const big = textWithEditorContext("look", { root, selection: { path: "a", startLine: 1, endLine: 1, text: "x".repeat(50_000) }, openTabs: Array.from({ length: 40 }, (_, i) => `f${i}`) });
    expect(big.length).toBeLessThan(10_000);
    expect(big).toContain("f19");
    expect(big).not.toContain("f20,");
    expect(() => textWithEditorContext("x", { root, activeFile: "" })).toThrow(/malformed/);
    expect(() => textWithEditorContext("x", { root, extra: 1 })).toThrow(/malformed/);
    expect(splitEditorContext(appendEditorContext("q", { root: "/r" })).context).toEqual({ workspace: "/r" });
  });
});
