// The ASTER IDE's terminals, hosted in Electron's main process. node-pty
// ships N-API prebuilds, so one binary serves Electron on every Mac and
// Windows build without a native rebuild; when it cannot load (or cannot
// spawn), a plain piped shell keeps the panel usable as a "limited
// terminal". Each terminal belongs to the window that opened it and dies
// with that window, a profile switch, or quit.
import { spawn as spawnChild } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { platform } from "./platform/index.mjs";

export const MAX_SESSIONS_PER_OWNER = 6;
const FLUSH_MS = 16;
const MAX_WRITE_CHARS = 64 * 1024;

/** Variables the editor's shell must not inherit: the app's own wiring and
 * anything that looks like a credential. The user's shell profile sets
 * whatever they want back. */
const DROP_PREFIX = /^(?:ASTER_|ELECTRON_|CHROME_|NODE_OPTIONS$|VSCODE_)/;
const SECRET_NAME = /(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|ANON_KEY|PRIVATE_KEY|CREDENTIALS?)$/i;

export function terminalEnv(source = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || DROP_PREFIX.test(key) || SECRET_NAME.test(key)) continue;
    env[key] = value;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  env.TERM_PROGRAM = "ASTER";
  return env;
}

/** node-pty's helper must be executable; pnpm and some unpackers drop the
 * bit. Restore it where we can, in the asar.unpacked copy too. */
export function ensureSpawnHelper(packageDir, { id, terminal } = platform, arch = process.arch) {
  if (!terminal.hasPtySpawnHelper || !packageDir) return;
  const dirs = [packageDir, packageDir.replace(/app\.asar([\\/])/, "app.asar.unpacked$1")];
  for (const dir of dirs) {
    for (const helper of [join(dir, "prebuilds", `${id}-${arch}`, "spawn-helper"), join(dir, "build", "Release", "spawn-helper")]) {
      if (!existsSync(helper)) continue;
      try {
        accessSync(helper, constants.X_OK);
      } catch {
        try { chmodSync(helper, 0o755); } catch { /* read-only install: pipes will be used */ }
      }
    }
  }
}

/**
 * Load node-pty, or null. Never throws. The packaged app ships no
 * node_modules: its copy is staged in Resources/ide-native/node-pty by
 * scripts/prepare-ide-natives.mjs; a source checkout uses the dependency.
 */
export function loadNodePty(requireFrom = import.meta.url, resourcesPath = process.resourcesPath) {
  const staged = resourcesPath ? join(resourcesPath, "ide-native", "node-pty") : null;
  if (staged && existsSync(join(staged, "package.json"))) {
    try {
      ensureSpawnHelper(staged);
      return createRequire(join(staged, "package.json"))("./lib/index.js");
    } catch { /* fall through to the dependency, then pipes */ }
  }
  try {
    const require = createRequire(requireFrom);
    const packageDir = dirname(require.resolve("node-pty/package.json"));
    ensureSpawnHelper(packageDir);
    return require("node-pty");
  } catch {
    return null;
  }
}

/**
 * @param {{
 *   loadPty?: () => any,
 *   spawn?: typeof spawnChild,
 *   terminal?: typeof platform.terminal,
 *   env?: NodeJS.ProcessEnv,
 * }} [options]
 */
export function createIdePtyHost(options = {}) {
  const terminal = options.terminal ?? platform.terminal;
  const baseEnv = options.env ?? process.env;
  const spawn = options.spawn ?? spawnChild;
  let ptyModule;
  const pty = () => {
    if (ptyModule === undefined) ptyModule = (options.loadPty ?? (() => loadNodePty()))() ?? null;
    return ptyModule;
  };
  /** @type {Map<string, { owner: number, mode: "pty" | "pipe", write: (d: string) => void, resize: (c: number, r: number) => void, kill: () => void }>} */
  const sessions = new Map();

  function batcher(send) {
    let pending = "";
    let timer = null;
    const flush = () => {
      timer = null;
      if (!pending) return;
      const chunk = pending;
      pending = "";
      send(chunk);
    };
    return {
      push(chunk) {
        pending += chunk;
        timer ??= setTimeout(flush, FLUSH_MS);
      },
      flush() {
        if (timer) clearTimeout(timer);
        flush();
      },
    };
  }

  /**
   * @param {{ owner: number, cwd: string, cols?: number, rows?: number,
   *   file?: string, args?: string[], requirePty?: boolean,
   *   onData: (data: string) => void, onExit: (code: number | null) => void }} input
   */
  function create(input) {
    if (!input.cwd || !existsSync(input.cwd) || !statSync(input.cwd).isDirectory()) {
      throw new Error("The workspace folder no longer exists");
    }
    const owned = [...sessions.values()].filter((session) => session.owner === input.owner).length;
    if (owned >= MAX_SESSIONS_PER_OWNER) throw new Error(`At most ${MAX_SESSIONS_PER_OWNER} terminals can be open in one window`);
    const id = randomUUID();
    const hasCustomProgram = typeof input.file === "string" && input.file.length > 0;
    const shell = hasCustomProgram
      ? { file: input.file, args: Array.isArray(input.args) ? input.args : [] }
      : terminal.defaultShell(baseEnv);
    const env = terminalEnv(baseEnv);
    const cols = clampSize(input.cols, 80);
    const rows = clampSize(input.rows, 24);
    const out = batcher(input.onData);
    let exited = false;
    const finish = (code) => {
      if (exited) return;
      exited = true;
      out.flush();
      sessions.delete(id);
      input.onExit(code);
    };

    const nodePty = pty();
    if (nodePty) {
      try {
        const term = nodePty.spawn(shell.file, shell.args, { name: "xterm-256color", cols, rows, cwd: input.cwd, env, useConpty: true });
        term.onData((data) => out.push(data));
        term.onExit(({ exitCode }) => finish(exitCode));
        sessions.set(id, {
          owner: input.owner,
          mode: "pty",
          write: (data) => term.write(data),
          resize: (c, r) => { try { term.resize(clampSize(c, cols), clampSize(r, rows)); } catch { /* exited */ } },
          kill: () => { try { term.kill(); } catch { /* exited */ } },
        });
        return { id, mode: "pty", shell: shell.file };
      } catch (error) {
        if (input.requirePty) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Could not start an interactive terminal (PTY): ${message}`);
        }
        // fall through to a piped shell
      }
    } else if (input.requirePty) {
      throw new Error("An interactive terminal (node-pty) is required for this CLI, but none is available.");
    }

    const args = terminal.pipeShellArgs();
    const child = spawn(shell.file, args, { cwd: input.cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    // Pipes carry bare "\n"; a terminal needs "\r\n" to return the cursor.
    const toTerminal = (data) => out.push(String(data).replace(/\r?\n/g, "\r\n"));
    child.stdout?.on("data", toTerminal);
    child.stderr?.on("data", toTerminal);
    child.on("error", (error) => {
      out.push(`\r\n[ASTER] could not start ${shell.file}: ${error.message}\r\n`);
      finish(null);
    });
    child.on("exit", (code) => finish(code));
    sessions.set(id, {
      owner: input.owner,
      mode: "pipe",
      write: (data) => { if (child.stdin?.writable) child.stdin.write(data); },
      resize: () => {},
      kill: () => { try { child.kill(); } catch { /* exited */ } },
    });
    return { id, mode: "pipe", shell: shell.file };
  }

  function owned(owner, id) {
    const session = sessions.get(id);
    return session && session.owner === owner ? session : null;
  }

  return {
    create,
    write(owner, id, data) {
      if (typeof data !== "string" || data.length > MAX_WRITE_CHARS) return false;
      const session = owned(owner, id);
      session?.write(data);
      return Boolean(session);
    },
    resize(owner, id, cols, rows) {
      owned(owner, id)?.resize(cols, rows);
    },
    kill(owner, id) {
      owned(owner, id)?.kill();
    },
    killOwner(owner) {
      for (const session of sessions.values()) if (session.owner === owner) session.kill();
    },
    killAll() {
      for (const session of sessions.values()) session.kill();
    },
    count: () => sessions.size,
  };
}

function clampSize(value, fallback) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 2 && n <= 1000 ? n : fallback;
}
