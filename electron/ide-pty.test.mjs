import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { MAX_SESSIONS_PER_OWNER, createIdePtyHost, defaultShell, loadNodePty, terminalEnv } from "./ide-pty.mjs";

const dirs = [];
const hosts = [];
afterEach(() => {
  for (const host of hosts.splice(0)) host.killAll();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aster-ide-pty-")));
  dirs.push(dir);
  return dir;
}

function run(host, cwd, input) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`timed out; saw: ${output}`)), 15_000);
    const session = host.create({
      owner: 1,
      cwd,
      onData: (data) => { output += data; },
      onExit: (code) => { clearTimeout(timer); resolve({ output, code, session }); },
    });
    host.write(1, session.id, input);
  });
}

describe("terminal env and shell", () => {
  it("drops the app's wiring and credential-looking variables", () => {
    const env = terminalEnv({ PATH: "/bin", HOME: "/h", ASTER_DATA_DIR: "/d", ASTER_DESKTOP_PARENT: "1", GITHUB_TOKEN: "t", OPENAI_API_KEY: "k", ASTER_SUPABASE_ANON_KEY: "a", ELECTRON_RUN_AS_NODE: "1", LANG: "en" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", LANG: "en", TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "ASTER" });
  });

  it("starts the person's login shell, PowerShell on Windows", () => {
    expect(defaultShell("darwin", { SHELL: "/bin/fish" })).toEqual({ file: "/bin/fish", args: ["-l"] });
    expect(defaultShell("darwin", {})).toEqual({ file: "/bin/zsh", args: ["-l"] });
    expect(defaultShell("win32", {})).toEqual({ file: "powershell.exe", args: ["-NoLogo"] });
  });
});

describe.skipIf(process.platform === "win32")("terminal host", () => {
  it("runs a real pty in the workspace folder when node-pty loads", async () => {
    if (!loadNodePty()) return;
    const cwd = folder();
    const host = createIdePtyHost({ env: { ...process.env, ASTER_IDE_SHELL: "/bin/sh" } });
    hosts.push(host);
    const { output, code, session } = await run(host, cwd, "pwd; exit 3\n");
    expect(session.mode).toBe("pty");
    expect(output).toContain(cwd);
    expect(code).toBe(3);
  });

  it("falls back to a piped shell when node-pty is unavailable", async () => {
    const cwd = folder();
    const host = createIdePtyHost({ loadPty: () => null, env: { ...process.env, ASTER_IDE_SHELL: "/bin/sh" } });
    hosts.push(host);
    const { output, code, session } = await run(host, cwd, "pwd\nexit 0\n");
    expect(session.mode).toBe("pipe");
    expect(output).toContain(`${cwd}\r\n`);
    expect(code).toBe(0);
  });

  it("keeps terminals per window and caps how many one window opens", () => {
    const cwd = folder();
    const host = createIdePtyHost({ loadPty: () => null, env: { ...process.env, ASTER_IDE_SHELL: "/bin/sh" } });
    hosts.push(host);
    const ids = Array.from({ length: MAX_SESSIONS_PER_OWNER }, () => host.create({ owner: 7, cwd, onData() {}, onExit() {} }).id);
    expect(() => host.create({ owner: 7, cwd, onData() {}, onExit() {} })).toThrow(/At most/);
    expect(host.write(8, ids[0], "echo nope\n")).toBe(false);
    expect(host.write(7, ids[0], "x".repeat(70_000))).toBe(false);
    expect(host.write(7, ids[0], "true\n")).toBe(true);
    expect(() => host.create({ owner: 7, cwd: join(cwd, "missing"), onData() {}, onExit() {} })).toThrow(/no longer exists/);
  });
});

describe("packaged node-pty", () => {
  it("loads the copy staged in Resources/ide-native before the dependency", async () => {
    const { stageTarget } = await import("../scripts/prepare-ide-natives.mjs");
    const target = `${process.platform}-${process.arch}`;
    const out = folder();
    const staged = stageTarget(target, { out, log: { warn() {} } });
    if (!staged.pty) return; // no prebuild for this host: pipes are the packaged behaviour
    const resources = folder();
    const { renameSync } = await import("node:fs");
    renameSync(join(out, target), join(resources, "ide-native"));
    const pty = loadNodePty("file:///nonexistent/main.mjs", resources);
    expect(typeof pty?.spawn).toBe("function");
    expect(loadNodePty("file:///nonexistent/main.mjs", folder())).toBeNull();
  });
});
