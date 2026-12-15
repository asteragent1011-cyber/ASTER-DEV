import { describe, expect, it } from "vitest";

import { EDITOR_CONTEXT_LIMITS, renderEditorContext, splitEditorContext, appendEditorContext } from "../../../shared/ide/editor-context";
import { ACTIVITY_BAR_WIDTH, ASSISTANT_MIN_WIDTH, EDITOR_MIN_WIDTH, PANE_SEPARATOR_WIDTH, baseName, captureEditorContext, codingAffinity, fitPanes, formatFileSize, parentOf, shortcutLabel, fuzzyScore, splitCodingBlobs, gitBadge, gitDecorations, languageForPath, localServerUrls, rankFiles, terminalTail } from "./workbench";
import { busyElsewhere } from "@/components/ide/AssistantPane";
import type { Bot, Group } from "@/state/store";

describe("quick open ranking", () => {
  it("matches subsequences and prefers file names and tight matches", () => {
    expect(fuzzyScore("xyz", "src/app.ts")).toBeNull();
    const ranked = rankFiles("app", ["src/lib/application/util.ts", "src/App.tsx", "docs/approach.md"]);
    expect(ranked[0]).toBe("src/App.tsx");
    expect(rankFiles("", ["b", "a"], 1)).toHaveLength(1);
  });
});

describe("editor context capture", () => {
  it("caps tabs, selection and terminal and strips terminal colour codes", () => {
    const context = captureEditorContext({
      root: "/p",
      name: "p",
      activeFile: "a.ts",
      cursor: { line: 3, column: 1 },
      openTabs: Array.from({ length: 40 }, (_, i) => `f${i}.ts`),
      memoryFiles: ["AGENTS.md"],
      selection: { path: "a.ts", startLine: 1, endLine: 2, text: "x".repeat(20_000), language: "typescript" },
      terminal: "\u001b[31mError: boom\u001b[0m\n",
    });
    expect(context.openTabs).toHaveLength(EDITOR_CONTEXT_LIMITS.openTabs);
    expect(context.selection!.text.length).toBeLessThanOrEqual(EDITOR_CONTEXT_LIMITS.selectionChars + 40);
    expect(context.selection!.language).toBe("typescript");
    expect(context.terminal).toBe("Error: boom");
    expect(context.memoryFiles).toEqual(["AGENTS.md"]);
  });

  it("drops a blank selection and an unsafe language id", () => {
    const context = captureEditorContext({ root: "/p", name: "p", openTabs: [], selection: { path: "a", startLine: 1, endLine: 1, text: "  ", language: "x" } });
    expect(context.selection).toBeUndefined();
    const odd = captureEditorContext({ root: "/p", name: "p", openTabs: [], selection: { path: "a", startLine: 1, endLine: 1, text: "y", language: "a b\"c" } });
    expect(odd.selection!.language).toBeUndefined();
  });

  it("round-trips through the message fence the chat strips", () => {
    const context = captureEditorContext({ root: "/p", name: "p", activeFile: "a.ts", openTabs: ["a.ts"], selection: { path: "a.ts", startLine: 4, endLine: 9, text: "```\nconst a = 1;\n```" } });
    const text = appendEditorContext("why does this fail?", context);
    const split = splitEditorContext(text);
    expect(split.visible).toBe("why does this fail?");
    expect(split.context).toMatchObject({ workspace: "p", file: "a.ts", lines: "4-9" });
    expect(renderEditorContext(context)).toContain("const a = 1;");
  });
});

describe("git badges", () => {
  it("names each porcelain state", () => {
    expect(gitBadge({ path: "a", index: "?", worktree: "?" }).tone).toBe("untracked");
    expect(gitBadge({ path: "a", index: "U", worktree: "U" }).tone).toBe("conflict");
    expect(gitBadge({ path: "a", index: "R", worktree: " ", from: "b" }).letter).toBe("R");
    expect(gitBadge({ path: "a", index: " ", worktree: "M" }).letter).toBe("M");
    const map = gitDecorations([{ path: "src/x/a.ts", index: " ", worktree: "M" }]);
    expect(map.get("src")).toBe("folder");
    expect(map.get("src/x")).toBe("folder");
  });
});

describe("terminal helpers", () => {
  it("keeps the last lines without trailing blanks", () => {
    expect(terminalTail("a\nb\nc\n\n", 2)).toBe("b\nc");
  });
  it("finds local server addresses only", () => {
    expect(localServerUrls("  ➜ Local: http://localhost:5173/\n remote https://example.com:443 http://127.0.0.1:8080")).toEqual(["http://localhost:5173/", "http://127.0.0.1:8080"]);
  });
});

describe("language detection", () => {
  const languages = [
    { id: "typescript", extensions: [".ts", ".tsx"] },
    { id: "dockerfile", extensions: [".dockerfile"], filenames: ["Dockerfile"] },
    { id: "javascript", extensions: [".js"] },
    { id: "json", extensions: [".json", ".d.json"] },
  ];
  it("prefers file names, then the longest extension", () => {
    expect(languageForPath("deploy/Dockerfile", languages)).toBe("dockerfile");
    expect(languageForPath("a/b.TSX", languages)).toBe("typescript");
    expect(languageForPath("x.d.json", languages)).toBe("json");
    expect(languageForPath("README", languages)).toBe("plaintext");
  });
});

describe("busy folder detection", () => {
  it("lists other busy threads in the same folder, not the bound one", () => {
    const bots = [
      { id: "b1", name: "Koda", tasks: [{ threadId: "t1", busy: true, cwd: "/p", title: "fix" }, { threadId: "t2", busy: true, cwd: "/p" }, { threadId: "t3", busy: true, cwd: "/other" }] },
    ] as unknown as Bot[];
    const groups = [
      { id: "g1", name: "Dev", dm: false, working: true, threadId: "gt", cwd: "/p" },
      { id: "g2", name: "DM", dm: true, working: true, threadId: "dt", cwd: "/p" },
    ] as unknown as Group[];
    expect(busyElsewhere("/p", bots, groups, "t2").map((item) => item.threadId)).toEqual(["t1", "gt"]);
  });
});

describe("fitPanes", () => {
  const base = { side: 260, ai: 420, sideOpen: true, aiOpen: true };

  it("docks everything at full size when the window is wide", () => {
    expect(fitPanes({ ...base, width: 1440 })).toEqual({ side: "dock", ai: "dock", sideWidth: 260, aiWidth: 420 });
  });

  it("shrinks the assistant, then the side panel, keeping the editor's minimum", () => {
    const fit = fitPanes({ ...base, width: 900 });
    expect(fit.side).toBe("dock");
    expect(fit.ai).toBe("dock");
    expect(fit.aiWidth).toBe(ASSISTANT_MIN_WIDTH);
    expect(ACTIVITY_BAR_WIDTH + fit.sideWidth + fit.aiWidth + 2 * PANE_SEPARATOR_WIDTH + EDITOR_MIN_WIDTH).toBeLessThanOrEqual(900);
  });

  it("folds the side panel before the assistant leaves the row", () => {
    const fit = fitPanes({ ...base, width: 700 });
    expect(fit.side).toBe("folded");
    expect(fit.ai).toBe("dock");
    expect(ACTIVITY_BAR_WIDTH + fit.aiWidth + PANE_SEPARATOR_WIDTH + EDITOR_MIN_WIDTH).toBeLessThanOrEqual(700);
  });

  it("floats the assistant over the editor when even that does not fit", () => {
    const fit = fitPanes({ ...base, width: 560 });
    expect(fit).toMatchObject({ side: "folded", ai: "overlay" });
    expect(fit.aiWidth).toBeLessThanOrEqual(560 - ACTIVITY_BAR_WIDTH);
  });

  it("keeps closed panes closed", () => {
    expect(fitPanes({ ...base, sideOpen: false, aiOpen: false, width: 400 })).toMatchObject({ side: "closed", ai: "closed" });
  });
});

describe("splitCodingBlobs", () => {
  it("puts blobs whose title, description or soul is about software first", () => {
    const bots = [
      { name: "Aura", title: "Glow-Up Coach", description: "Skincare, grooming, posture." },
      { name: "Syntax", title: "DSA & Coding Interview Coach", description: "Algorithms, data structures, LeetCode." },
      { name: "Ledger", title: "Personal Finance", description: "Budgeting and capital gains." },
      { name: "Architect", title: "System Design & Engineering Mentor", description: "Project architecture." },
      { name: "Quiet", title: "", description: "", soul: "You review pull requests and write unit tests." },
    ];
    const { coding, other } = splitCodingBlobs(bots);
    expect(coding.map((bot) => bot.name)).toEqual(["Syntax", "Architect", "Quiet"]);
    expect(other.map((bot) => bot.name)).toEqual(["Aura", "Ledger"]);
  });

  it("counts a blob that already worked in the IDE", () => {
    const { coding } = splitCodingBlobs([{ name: "Yuki", title: "Marketing Agent", tasks: [{ title: "IDE · PortfolioEditorial" }] }]);
    expect(coding.map((bot) => bot.name)).toEqual(["Yuki"]);
  });

  it("matches whole words only", () => {
    expect(codingAffinity({ name: "x", description: "contest capital codename" })).toBe(0);
  });
});

describe("Windows paths and shortcuts", () => {
  it("splits a Windows workspace root on backslashes", () => {
    expect(parentOf("C:\\Users\\me\\Projects\\site")).toBe("C:\\Users\\me\\Projects");
    expect(baseName("C:\\Users\\me\\Projects\\site")).toBe("site");
    expect(parentOf("src/app.ts")).toBe("src");
  });

  it("writes shortcuts the way each OS does", () => {
    expect(shortcutLabel("P", {}, "darwin")).toBe("⌘P");
    expect(shortcutLabel("F", { shift: true }, "darwin")).toBe("⇧⌘F");
    expect(shortcutLabel("P", {}, "win32")).toBe("Ctrl+P");
    expect(shortcutLabel("F", { shift: true }, "win32")).toBe("Ctrl+Shift+F");
  });
});

it("writes file sizes in the unit people read", () => {
  expect([0, 1023, 1024, 1536, 5 * 1024 * 1024].map(formatFileSize)).toEqual(["0 B", "1023 B", "1.0 KB", "1.5 KB", "5.0 MB"]);
});
