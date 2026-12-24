import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

const mac = createMacPlatform().terminal;
const win = createWindowsPlatform().terminal;
const linux = createLinuxPlatform().terminal;

describe("platform.terminal.defaultShell", () => {
  it("starts the person's login shell, zsh on a Mac and bash on Linux by default", () => {
    expect(mac.defaultShell({ SHELL: "/bin/fish" })).toEqual({ file: "/bin/fish", args: ["-l"] });
    expect(mac.defaultShell({})).toEqual({ file: "/bin/zsh", args: ["-l"] });
    expect(linux.defaultShell({})).toEqual({ file: "/bin/bash", args: ["-l"] });
    expect(linux.defaultShell({ SHELL: "/bin/zsh", ASTER_IDE_SHELL: "/bin/sh" })).toEqual({ file: "/bin/sh", args: ["-l"] });
  });

  it("starts PowerShell on Windows, whatever SHELL says", () => {
    expect(win.defaultShell({ SHELL: "/bin/bash" })).toEqual({ file: "powershell.exe", args: ["-NoLogo"] });
    expect(win.defaultShell({ ASTER_IDE_SHELL: "pwsh.exe" })).toEqual({ file: "pwsh.exe", args: ["-NoLogo"] });
  });

  it("keeps a piped shell interactive", () => {
    expect(mac.pipeShellArgs()).toEqual(["-i"]);
    expect(linux.pipeShellArgs()).toEqual(["-i"]);
    expect(win.pipeShellArgs()).toEqual(["-NoLogo", "-NoExit", "-Command", "-"]);
  });

  it("fixes node-pty's spawn helper only where it has one", () => {
    expect([mac, win, linux].map((terminal) => terminal.hasPtySpawnHelper)).toEqual([true, false, true]);
  });
});

describe("platform.terminal process trees", () => {
  it("kills the whole process group on macOS and Linux", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    try {
      mac.killProcessTree({ pid: 4321, kill: vi.fn() });
      expect(kill).toHaveBeenCalledWith(-4321, "SIGKILL");
    } finally {
      kill.mockRestore();
    }
  });

  it("falls back to the child itself when the group is gone", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => { throw new Error("ESRCH"); });
    const child = { pid: 4321, kill: vi.fn() };
    try {
      linux.killProcessTree(child);
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    } finally {
      kill.mockRestore();
    }
  });

  it("asks taskkill for the tree on Windows, and kills the child if taskkill fails", () => {
    const killer = new EventEmitter();
    const spawn = vi.fn(() => killer);
    const child = { pid: 4321, kill: vi.fn() };
    win.killProcessTree(child, spawn);
    expect(spawn).toHaveBeenCalledWith("taskkill", ["/PID", "4321", "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.emit("error", new Error("missing"));
    expect(child.kill).toHaveBeenCalled();
  });
});

describe("platform.terminal.sharedShell", () => {
  it("runs a lent computer's command in /bin/sh, in its own process group", () => {
    expect(mac.sharedShell("echo hi")).toEqual({ file: "/bin/sh", args: ["-c", "echo hi"], detached: true });
    expect(linux.sharedShell("echo hi")).toEqual({ file: "/bin/sh", args: ["-c", "echo hi"], detached: true });
  });

  it("runs it through PowerShell on Windows, with the text encoded and built-ins first", () => {
    const shell = win.sharedShell("echo 'hi'");
    expect(shell).toMatchObject({ file: "powershell.exe", detached: false });
    expect(shell.args.slice(0, 3)).toEqual(["-NoProfile", "-NonInteractive", "-Command"]);
    expect(shell.args[3]).toContain('$env:PSModulePath = "$PSHOME\\Modules;$env:PSModulePath"');
    expect(shell.args[3]).toContain(`-EncodedCommand '${Buffer.from("echo 'hi'", "utf16le").toString("base64")}'`);
    expect(shell.args[3]).toMatch(/exit \$LASTEXITCODE$/);
  });
});
