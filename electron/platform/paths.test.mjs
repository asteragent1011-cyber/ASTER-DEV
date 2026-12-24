import * as nodeFs from "node:fs";
import { mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

const mac = createMacPlatform({ execFileSync: vi.fn() });
const win = createWindowsPlatform();
const linux = createLinuxPlatform();

describe("platform.paths.withHostBinDirs", () => {
  it("gives a Finder-launched Mac app ~/.local/bin and Homebrew", () => {
    expect(mac.paths.withHostBinDirs("/usr/bin:/bin", "/Users/me")).toBe("/Users/me/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin");
    // nothing duplicated, existing order kept
    expect(mac.paths.withHostBinDirs("/opt/homebrew/bin:/usr/bin", "/Users/me")).toBe("/Users/me/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin");
  });

  it("gives Linux ~/.local/bin and /usr/local/bin, without Homebrew", () => {
    expect(linux.paths.withHostBinDirs(undefined, "/home/me")).toBe("/home/me/.local/bin:/usr/local/bin");
  });

  it("leaves a Windows PATH as it is", () => {
    expect(win.paths.withHostBinDirs("C:\\Windows;C:\\Tools", "C:\\Users\\me")).toBe("C:\\Windows;C:\\Tools");
    expect(win.paths.withHostBinDirs(undefined, "C:\\Users\\me")).toBe("");
  });
});

describe("platform.paths.homeAliases", () => {
  it("walks a Mac home again under the data volume, once", () => {
    expect(mac.paths.homeAliases("/Users/me")).toEqual(["/System/Volumes/Data/Users/me"]);
    expect(mac.paths.homeAliases("/System/Volumes/Data/Users/me")).toEqual([]);
  });

  it("has no aliases elsewhere", () => {
    expect(win.paths.homeAliases("C:\\Users\\me")).toEqual([]);
    expect(linux.paths.homeAliases("/home/me")).toEqual([]);
  });
});

describe("platform.paths.legacyLogsFolder", () => {
  it("names the old ~/Library/Logs folder on a Mac", () => {
    expect(mac.paths.legacyLogsFolder("/Users/me/Library/Logs/aster", "openmausbot")).toBe("/Users/me/Library/Logs/openmausbot");
  });

  it("has none where logs live inside the user-data folder", () => {
    expect(win.paths.legacyLogsFolder("C:\\x\\logs", "openmausbot")).toBeNull();
    expect(linux.paths.legacyLogsFolder("/home/me/.config/aster/logs", "openmausbot")).toBeNull();
  });
});

describe("platform.files.copyTree", () => {
  it("clones with cp -c on a Mac", () => {
    const execFileSync = vi.fn();
    createMacPlatform({ execFileSync }).files.copyTree("/from", "/to", nodeFs);
    expect(execFileSync).toHaveBeenCalledWith("/bin/cp", ["-cRp", "/from", "/to"]);
  });

  it.runIf(process.platform !== "win32")("copies elsewhere, keeping links as links", () => {
    for (const module of [win, linux]) {
      const dir = mkdtempSync(join(tmpdir(), "aster-copy-tree-"));
      try {
        nodeFs.mkdirSync(join(dir, "from"));
        writeFileSync(join(dir, "from", "a.txt"), "a");
        symlinkSync("a.txt", join(dir, "from", "link"));
        module.files.copyTree(join(dir, "from"), join(dir, "to"), nodeFs);
        expect(readFileSync(join(dir, "to", "a.txt"), "utf8")).toBe("a");
        expect(readlinkSync(join(dir, "to", "link"))).toBe("a.txt");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
