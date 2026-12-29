// Official Freebuff CLI resolution and spawn-argument helpers.
// Keeps Freebuff strictly as a visible interactive terminal process (ConPTY /
// PTY) using the unmodified official binary — no scraping, no hidden shells,
// no shell string concatenation, and no reading of credential contents.
import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { platform as hostPlatform } from "./platform/index.mjs";

export const FREEBUFF_INSTALL_COMMAND = "npm install -g freebuff";
export const FREEBUFF_PRIVACY_URL = "https://freebuff.com/privacy-policy";
export const FREEBUFF_NODE_DOWNLOAD_URL = "https://nodejs.org/en/download";
export const FREEBUFF_SUPPORTED_TARGETS = new Set([
  "win32-x64",
  "darwin-arm64",
  "darwin-x64",
  "linux-x64",
  "linux-arm64",
]);

export function isFreebuffPlatformSupported(platform = hostPlatform.id, arch = process.arch) {
  return FREEBUFF_SUPPORTED_TARGETS.has(`${platform}-${arch}`);
}

function pathFor(platform) {
  return platform === "win32" ? win32 : posix;
}

function defaultIsFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function defaultIsExecutable(filePath, platform) {
  if (!defaultIsFile(filePath)) return false;
  if (platform === "win32") return true;
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultIsNonEmptyFile(filePath) {
  try {
    const stat = statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function nvmBinDirs(home, p, readDir = readdirSync) {
  if (!home) return [];
  try {
    const base = p.join(home, ".nvm", "versions", "node");
    return readDir(base)
      .filter((v) => String(v).startsWith("v"))
      .sort((a, b) => String(b).localeCompare(String(a), undefined, { numeric: true }))
      .map((v) => p.join(base, String(v), "bin"));
  } catch {
    return [];
  }
}

/**
 * Candidate absolute directories where `freebuff` may be installed globally.
 * Skips relative PATH entries (such as `.`) to prevent workspace PATH hijacking.
 * Includes standard GUI-launch locations (matching server/env-path.ts) so
 * macOS Finder/Dock launches find Homebrew, npm-global, nvm, fnm, Volta, etc.
 * without executing shell init scripts.
 */
function searchDirs(env = process.env, platform = hostPlatform.id, home = homedir(), readDir = readdirSync) {
  const p = pathFor(platform);
  const sep = platform === "win32" ? ";" : ":";
  const pathVal = env.PATH ?? env.Path ?? "";
  const seen = new Set();
  const dirs = [];
  const add = (dir) => {
    if (typeof dir !== "string") return;
    const trimmed = dir.trim();
    if (!trimmed || !p.isAbsolute(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    dirs.push(trimmed);
  };

  for (const dir of pathVal.split(sep)) add(dir);

  if (platform === "win32") {
    if (env.APPDATA) add(p.join(env.APPDATA, "npm"));
    return dirs;
  }

  const userHome = env.HOME || home;
  if (platform === "darwin") {
    add("/opt/homebrew/bin"); // Homebrew on Apple Silicon
    add("/usr/local/bin"); // Homebrew on Intel / classic installs
  } else {
    add("/usr/local/bin");
  }
  if (userHome) {
    add(p.join(userHome, ".local", "bin"));
    add(p.join(userHome, ".npm-global", "bin"));
    add(p.join(userHome, ".volta", "bin"));
    add(p.join(userHome, ".bun", "bin"));
    add(p.join(userHome, ".asdf", "shims"));
    add(p.join(userHome, ".local", "share", "mise", "shims"));
    add(p.join(userHome, ".fnm", "aliases", "default", "bin"));
    add(p.join(userHome, ".local", "share", "fnm", "aliases", "default", "bin"));
    for (const dir of nvmBinDirs(userHome, p, readDir)) add(dir);
  }
  return dirs;
}

/**
 * Resolve a safe `node` executable for launching npm's JS entry point directly
 * without invoking `cmd.exe`.
 */
function resolveNodeBinary(env = process.env, platform = hostPlatform.id, isFile = defaultIsFile, home = homedir(), readDir = readdirSync) {
  const p = pathFor(platform);
  const name = platform === "win32" ? "node.exe" : "node";
  for (const dir of searchDirs(env, platform, home, readDir)) {
    const candidate = p.join(dir, name);
    if (isFile(candidate)) return candidate;
  }
  if (platform === "win32") {
    const fallback = p.join(env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe");
    if (isFile(fallback)) return fallback;
  }
  return null;
}

/**
 * Locate the official Freebuff CLI without invoking a shell.
 *
 * On Windows, npm installs `freebuff.cmd` alongside `node_modules\freebuff\index.js`.
 * Spawning `node <index.js>` directly avoids `cmd.exe` escaping pitfalls when
 * workspace paths contain spaces or shell metacharacters.
 *
 * @returns {{
 *   installed: true,
 *   command: string,
 *   argsPrefix: string[],
 *   displayPath: string,
 * } | {
 *   installed: false,
 *   reason: string,
 *   installCommand: string,
 * }}
 */
export function resolveFreebuffCli({
  env = process.env,
  platform = hostPlatform.id,
  home = homedir(),
  readDir = readdirSync,
  exists,
  isFile = exists ?? defaultIsFile,
  isExecutable = exists ?? ((filePath) => defaultIsExecutable(filePath, platform)),
} = {}) {
  const p = pathFor(platform);
  const dirs = searchDirs(env, platform, home, readDir);
  const names = platform === "win32"
    ? ["freebuff.exe", "freebuff.cmd"]
    : ["freebuff"];

  for (const dir of dirs) {
    for (const name of names) {
      const candidate = p.join(dir, name);
      if (!isExecutable(candidate)) continue;

      if (platform === "win32" && name.toLowerCase().endsWith(".cmd")) {
        const jsEntry = p.join(p.dirname(candidate), "node_modules", "freebuff", "index.js");
        const nodeBin = resolveNodeBinary(env, platform, isFile, home, readDir);
        if (isFile(jsEntry) && nodeBin) {
          return {
            installed: true,
            command: nodeBin,
            argsPrefix: [jsEntry],
            displayPath: candidate,
          };
        }
        continue;
      }

      return {
        installed: true,
        command: candidate,
        argsPrefix: [],
        displayPath: candidate,
      };
    }
  }

  return {
    installed: false,
    reason: `Freebuff CLI was not found on PATH. Install it with: ${FREEBUFF_INSTALL_COMMAND}`,
    installCommand: FREEBUFF_INSTALL_COMMAND,
  };
}

/**
 * Check whether Freebuff's official credential file exists and is non-empty.
 * This does NOT validate token expiry or server acceptance — Freebuff validates
 * the session itself when launched. Never reads, parses, or logs token contents.
 */
export function isFreebuffAuthenticated({
  env = process.env,
  platform = hostPlatform.id,
  home = homedir(),
  exists,
  isNonEmptyFile = exists ?? defaultIsNonEmptyFile,
} = {}) {
  const p = pathFor(platform);
  const userHome = env.USERPROFILE || env.HOME || home;
  const candidates = [
    p.join(userHome, ".config", "manicode", "credentials.json"),
    env.XDG_CONFIG_HOME ? p.join(env.XDG_CONFIG_HOME, "manicode", "credentials.json") : null,
    env.APPDATA ? p.join(env.APPDATA, "manicode", "credentials.json") : null,
  ].filter(Boolean);
  return candidates.some((file) => isNonEmptyFile(file));
}

/**
 * Locate the official `npm` CLI without invoking a shell.
 * On Windows, resolves `npm.cmd` to `node.exe <node_modules/npm/bin/npm-cli.js>`
 * so installation never goes through `cmd.exe`.
 *
 * @returns {{
 *   available: true,
 *   command: string,
 *   argsPrefix: string[],
 *   displayPath: string,
 * } | {
 *   available: false,
 *   reason: string,
 *   downloadUrl: string,
 * }}
 */
export function resolveNpmCli({
  env = process.env,
  platform = hostPlatform.id,
  home = homedir(),
  readDir = readdirSync,
  exists,
  isFile = exists ?? defaultIsFile,
  isExecutable = exists ?? ((filePath) => defaultIsExecutable(filePath, platform)),
} = {}) {
  const p = pathFor(platform);
  const dirs = searchDirs(env, platform, home, readDir);
  if (platform === "win32") {
    const programFilesNode = p.join(env.ProgramFiles || "C:\\Program Files", "nodejs");
    if (p.isAbsolute(programFilesNode) && !dirs.includes(programFilesNode)) dirs.push(programFilesNode);
  }
  const names = platform === "win32" ? ["npm.cmd"] : ["npm"];

  for (const dir of dirs) {
    for (const name of names) {
      const candidate = p.join(dir, name);
      if (!isExecutable(candidate)) continue;

      if (platform === "win32") {
        const npmCliJs = p.join(p.dirname(candidate), "node_modules", "npm", "bin", "npm-cli.js");
        const nodeBin = resolveNodeBinary(env, platform, isFile, home, readDir);
        if (isFile(npmCliJs) && nodeBin) {
          return {
            available: true,
            command: nodeBin,
            argsPrefix: [npmCliJs],
            displayPath: candidate,
          };
        }
        continue;
      }

      return {
        available: true,
        command: candidate,
        argsPrefix: [],
        displayPath: candidate,
      };
    }
  }

  return {
    available: false,
    reason: "Node.js and npm were not found on PATH. Install Node.js LTS from nodejs.org, then click Check again.",
    downloadUrl: FREEBUFF_NODE_DOWNLOAD_URL,
  };
}

/**
 * Build the safe argv array for launching the official Freebuff CLI.
 * Never uses shell string concatenation.
 *
 * @param {{ argsPrefix: string[] }} resolution
 * @param {{ action: "run" | "login" | "install", cwd?: string }} options
 * @returns {string[]}
 */
export function freebuffSpawnArgs(resolution, { action, cwd }) {
  if (action === "install") {
    return [...resolution.argsPrefix, "install", "-g", "freebuff"];
  }
  if (action === "login") {
    return [...resolution.argsPrefix, "login"];
  }
  if (action === "run") {
    if (typeof cwd !== "string" || !cwd.trim()) {
      throw new Error("A workspace folder is required to launch Freebuff.");
    }
    return [...resolution.argsPrefix, "--cwd", cwd];
  }
  throw new Error(`Unsupported Freebuff action: ${String(action)}`);
}
