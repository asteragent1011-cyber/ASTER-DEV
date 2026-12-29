import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  FREEBUFF_INSTALL_COMMAND,
  FREEBUFF_NODE_DOWNLOAD_URL,
  freebuffSpawnArgs,
  isFreebuffAuthenticated,
  isFreebuffPlatformSupported,
  resolveFreebuffCli,
  resolveNpmCli,
} from "./freebuff-cli.mjs";
import { createIdePtyHost } from "./ide-pty.mjs";

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aster-freebuff-test-")));
  dirs.push(dir);
  return dir;
}

describe("resolveFreebuffCli", () => {
  it("reports missing with install instructions when freebuff is not on PATH", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/home/dev" },
      platform: "linux",
      readDir: () => [],
      exists: () => false,
    });
    expect(res.installed).toBe(false);
    expect(res.installCommand).toBe(FREEBUFF_INSTALL_COMMAND);
    expect(res.reason).toContain(FREEBUFF_INSTALL_COMMAND);
  });

  it("resolves a POSIX binary directly without a shell", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/opt/bin:/usr/bin", HOME: "/home/dev" },
      platform: "darwin",
      readDir: () => [],
      exists: (p) => p === "/opt/bin/freebuff",
    });
    expect(res).toEqual({
      installed: true,
      command: "/opt/bin/freebuff",
      argsPrefix: [],
      displayPath: "/opt/bin/freebuff",
    });
  });

  it("discovers Apple Silicon Homebrew freebuff under bare Finder/Dock PATH", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
      platform: "darwin",
      readDir: () => [],
      exists: (p) => p === "/opt/homebrew/bin/freebuff",
    });
    expect(res).toEqual({
      installed: true,
      command: "/opt/homebrew/bin/freebuff",
      argsPrefix: [],
      displayPath: "/opt/homebrew/bin/freebuff",
    });
  });

  it("discovers Intel macOS Homebrew freebuff under /usr/local/bin", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
      platform: "darwin",
      readDir: () => [],
      exists: (p) => p === "/usr/local/bin/freebuff",
    });
    expect(res).toEqual({
      installed: true,
      command: "/usr/local/bin/freebuff",
      argsPrefix: [],
      displayPath: "/usr/local/bin/freebuff",
    });
  });

  it("discovers newest nvm node version when launched with bare GUI PATH on macOS", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
      platform: "darwin",
      readDir: () => ["v20.11.0", "v24.14.0", "v22.2.0"],
      exists: (p) =>
        p === "/Users/dev/.nvm/versions/node/v20.11.0/bin/freebuff" ||
        p === "/Users/dev/.nvm/versions/node/v24.14.0/bin/freebuff",
    });
    expect(res).toEqual({
      installed: true,
      command: "/Users/dev/.nvm/versions/node/v24.14.0/bin/freebuff",
      argsPrefix: [],
      displayPath: "/Users/dev/.nvm/versions/node/v24.14.0/bin/freebuff",
    });
  });

  it("discovers Linux ~/.npm-global/bin/freebuff", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/home/dev" },
      platform: "linux",
      readDir: () => [],
      exists: (p) => p === "/home/dev/.npm-global/bin/freebuff",
    });
    expect(res).toEqual({
      installed: true,
      command: "/home/dev/.npm-global/bin/freebuff",
      argsPrefix: [],
      displayPath: "/home/dev/.npm-global/bin/freebuff",
    });
  });

  it("skips non-executable POSIX files", () => {
    const res = resolveFreebuffCli({
      env: { PATH: "/opt/bin", HOME: "/home/dev" },
      platform: "linux",
      readDir: () => [],
      isFile: (p) => p === "/opt/bin/freebuff",
      isExecutable: () => false,
    });
    expect(res.installed).toBe(false);
  });

  it("ignores relative PATH entries to prevent workspace hijacking", () => {
    const res = resolveFreebuffCli({
      env: { PATH: ".:./bin:/usr/bin", HOME: "/home/dev" },
      platform: "linux",
      readDir: () => [],
      exists: (p) => p === "freebuff" || p === "./bin/freebuff",
    });
    expect(res.installed).toBe(false);
  });

  it("ignores a directory named freebuff on disk", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "freebuff"));
    const res = resolveFreebuffCli({
      env: { PATH: dir },
      platform: process.platform,
    });
    expect(res.installed).toBe(false);
  });

  it("resolves Windows npm freebuff.cmd to node.exe + index.js to avoid cmd.exe", () => {
    const npmDir = "C:\\Users\\Dev\\AppData\\Roaming\\npm";
    const cmdPath = win32.join(npmDir, "freebuff.cmd");
    const jsEntry = win32.join(npmDir, "node_modules", "freebuff", "index.js");
    const nodeExe = "C:\\Program Files\\nodejs\\node.exe";
    const files = new Set([cmdPath, jsEntry, nodeExe]);

    const res = resolveFreebuffCli({
      env: {
        PATH: "C:\\Program Files\\nodejs",
        APPDATA: "C:\\Users\\Dev\\AppData\\Roaming",
        ProgramFiles: "C:\\Program Files",
      },
      platform: "win32",
      exists: (p) => files.has(p),
    });

    expect(res).toEqual({
      installed: true,
      command: nodeExe,
      argsPrefix: [jsEntry],
      displayPath: cmdPath,
    });
  });

  it("skips a broken Windows freebuff.cmd shim when node_modules/freebuff/index.js is missing", () => {
    const npmDir = "C:\\Users\\Dev\\AppData\\Roaming\\npm";
    const cmdPath = win32.join(npmDir, "freebuff.cmd");
    const nodeExe = "C:\\Program Files\\nodejs\\node.exe";
    const files = new Set([cmdPath, nodeExe]);

    const res = resolveFreebuffCli({
      env: {
        PATH: "C:\\Program Files\\nodejs",
        APPDATA: "C:\\Users\\Dev\\AppData\\Roaming",
        ProgramFiles: "C:\\Program Files",
      },
      platform: "win32",
      exists: (p) => files.has(p),
    });

    expect(res.installed).toBe(false);
  });

  it("prefers native freebuff.exe on Windows when present", () => {
    const binDir = "C:\\tools";
    const exePath = win32.join(binDir, "freebuff.exe");
    const res = resolveFreebuffCli({
      env: { PATH: binDir },
      platform: "win32",
      exists: (p) => p === exePath,
    });
    expect(res).toEqual({
      installed: true,
      command: exePath,
      argsPrefix: [],
      displayPath: exePath,
    });
  });
});

describe("isFreebuffAuthenticated", () => {
  it("checks credential file existence using platform separators without reading contents", () => {
    const credPath = "/home/dev/.config/manicode/credentials.json";
    expect(isFreebuffAuthenticated({
      env: { HOME: "/home/dev" },
      platform: "linux",
      home: "/home/dev",
      exists: (p) => p === credPath,
    })).toBe(true);

    expect(isFreebuffAuthenticated({
      env: { HOME: "/home/dev" },
      platform: "linux",
      home: "/home/dev",
      exists: () => false,
    })).toBe(false);
  });

  it("treats an empty credentials.json file as not signed in", () => {
    const dir = tempDir();
    const credDir = join(dir, ".config", "manicode");
    mkdirSync(credDir, { recursive: true });
    writeFileSync(join(credDir, "credentials.json"), "");
    expect(isFreebuffAuthenticated({
      env: { USERPROFILE: dir, HOME: dir },
      platform: process.platform,
      home: dir,
    })).toBe(false);
  });
});

describe("freebuffSpawnArgs", () => {
  it("builds safe login and install argv", () => {
    expect(freebuffSpawnArgs({ argsPrefix: ["/path/index.js"] }, { action: "login" })).toEqual([
      "/path/index.js",
      "login",
    ]);
    expect(freebuffSpawnArgs({ argsPrefix: ["/path/npm-cli.js"] }, { action: "install" })).toEqual([
      "/path/npm-cli.js",
      "install",
      "-g",
      "freebuff",
    ]);
  });

  it("passes workspace paths with spaces, Unicode and shell metacharacters as a single argv element", () => {
    const weirdPath = "C:\\My Projects\\demo & test — café (1)";
    expect(freebuffSpawnArgs({ argsPrefix: [] }, { action: "run", cwd: weirdPath })).toEqual([
      "--cwd",
      weirdPath,
    ]);
  });

  it("rejects run without a workspace folder or unsupported action", () => {
    expect(() => freebuffSpawnArgs({ argsPrefix: [] }, { action: "run", cwd: "" })).toThrow(/workspace folder/i);
    expect(() => freebuffSpawnArgs({ argsPrefix: [] }, { action: "evil" })).toThrow(/unsupported freebuff action/i);
  });
});

describe("ide-pty requirePty enforcement", () => {
  it("throws instead of falling back to a piped shell when node-pty is unavailable", () => {
    const cwd = tempDir();
    const host = createIdePtyHost({ loadPty: () => null });
    expect(() => host.create({
      owner: 1,
      cwd,
      file: process.execPath,
      args: ["--version"],
      requirePty: true,
      onData() {},
      onExit() {},
    })).toThrow(/interactive terminal \(node-pty\) is required/i);
  });

  it("throws instead of falling back to a piped shell when node-pty spawn throws", () => {
    const cwd = tempDir();
    const host = createIdePtyHost({
      loadPty: () => ({
        spawn() {
          throw new Error("ConPTY failed");
        },
      }),
    });
    expect(() => host.create({
      owner: 1,
      cwd,
      file: process.execPath,
      args: ["--version"],
      requirePty: true,
      onData() {},
      onExit() {},
    })).toThrow(/Could not start an interactive terminal \(PTY\): ConPTY failed/);
  });
});

describe("isFreebuffPlatformSupported", () => {
  it("accepts official Freebuff targets and rejects unsupported ones", () => {
    expect(isFreebuffPlatformSupported("win32", "x64")).toBe(true);
    expect(isFreebuffPlatformSupported("darwin", "arm64")).toBe(true);
    expect(isFreebuffPlatformSupported("darwin", "x64")).toBe(true);
    expect(isFreebuffPlatformSupported("linux", "x64")).toBe(true);
    expect(isFreebuffPlatformSupported("linux", "arm64")).toBe(true);
    expect(isFreebuffPlatformSupported("win32", "ia32")).toBe(false);
    expect(isFreebuffPlatformSupported("win32", "arm64")).toBe(false);
    expect(isFreebuffPlatformSupported("freebsd", "x64")).toBe(false);
  });
});

describe("resolveNpmCli", () => {
  it("reports missing npm with official Node.js download link", () => {
    const res = resolveNpmCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/home/dev" },
      platform: "linux",
      readDir: () => [],
      exists: () => false,
    });
    expect(res).toEqual({
      available: false,
      reason: expect.stringContaining("Node.js and npm were not found"),
      downloadUrl: FREEBUFF_NODE_DOWNLOAD_URL,
    });
  });

  it("resolves Windows npm.cmd to node.exe + npm-cli.js without cmd.exe", () => {
    const nodeDir = "C:\\Program Files\\nodejs";
    const npmCmd = win32.join(nodeDir, "npm.cmd");
    const npmCliJs = win32.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js");
    const nodeExe = win32.join(nodeDir, "node.exe");
    const files = new Set([npmCmd, npmCliJs, nodeExe]);
    const res = resolveNpmCli({
      env: { PATH: "", ProgramFiles: "C:\\Program Files" },
      platform: "win32",
      exists: (p) => files.has(p),
    });
    expect(res).toEqual({
      available: true,
      command: nodeExe,
      argsPrefix: [npmCliJs],
      displayPath: npmCmd,
    });
  });

  it("discovers Apple Silicon Homebrew npm under bare Finder/Dock PATH", () => {
    const res = resolveNpmCli({
      env: { PATH: "/usr/bin:/bin", HOME: "/Users/dev" },
      platform: "darwin",
      readDir: () => [],
      exists: (p) => p === "/opt/homebrew/bin/npm",
    });
    expect(res).toEqual({
      available: true,
      command: "/opt/homebrew/bin/npm",
      argsPrefix: [],
      displayPath: "/opt/homebrew/bin/npm",
    });
  });

  it("skips non-executable POSIX npm files", () => {
    const res = resolveNpmCli({
      env: { PATH: "/opt/bin", HOME: "/home/dev" },
      platform: "linux",
      readDir: () => [],
      isFile: (p) => p === "/opt/bin/npm",
      isExecutable: () => false,
    });
    expect(res.available).toBe(false);
  });
});
