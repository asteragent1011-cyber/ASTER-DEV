// In-app auto-updater (electron-updater). Downloads are user-driven; macOS
// stages the downloaded ZIP immediately and the explicit restart applies it.
// One state object is broadcast on every transition.
//
// Only runs in the packaged app; in dev it's a no-op so the browser/dev shell
// is unaffected. A Mac build without a Developer ID signature (every local
// and ad-hoc build) cannot be updated in place by Squirrel.Mac, so it gets
// the manual updater instead: the release dmg, or a build from the local
// clone (electron/manual-updater.mjs).
// electron-updater is vendored (electron/vendor/electron-updater.cjs) because
// the packaged app ships no node_modules.
import { app, clipboard, ipcMain, shell } from "electron";
import localOriginModule from "./local-origin.cjs";
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  HAND_OFF_PACKAGE_TYPES,
  linuxPackageType,
  packageInstallCommand,
  stagedInstallFile,
} from "./package-install-command.mjs";
import { openBlankTerminal } from "./terminal-launch.mjs";
import { createUpdaterCoordinator } from "./updater-coordinator.mjs";
import { CHANNEL } from "./app-channel.mjs";
import { createManualUpdater } from "./manual-updater.mjs";
import {
  downloadToFile,
  isDeveloperIdSigned,
  readBuildCommit,
  runCommand,
  swapApplication,
} from "./update-fallback.mjs";

const require = createRequire(import.meta.url);

let autoUpdater = null;
let win = null;
// status: idle | checking | available | downloading | preparing | downloaded | installing | handed-off | error
let state = { status: "idle" };
let updaterCoordinator = null;
// The driver behind the IPC verbs: the electron-updater coordinator, or the
// manual updater for builds Squirrel.Mac cannot update in place.
let active = null;

function updaterLogger() {
  const directory = app.getPath("logs");
  const file = join(directory, "updater.log");
  const write = (level, values) => {
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const message = values
        .map((value) => (value instanceof Error ? value.stack ?? value.message : String(value)))
        .join(" ");
      appendFileSync(file, `[${new Date().toISOString()}] [${level}] ${message}\n`, { mode: 0o600 });
    } catch {
      // Logging must never make updating unavailable.
    }
  };
  return Object.fromEntries(["debug", "info", "warn", "error"].map((level) => [level, (...values) => write(level, values)]));
}

// A system package is the distro's to install, not ours. Left to
// electron-updater, a .deb update raises a polkit root prompt out of a chat
// app, runs `dpkg -i` (which resolves no dependencies) and replaces
// /opt/ASTER while this very process is still running.
const HAND_OFF_TYPES = new Set(HAND_OFF_PACKAGE_TYPES);

// Do what this app already does for engine installs: put the exact command on
// the clipboard and open a blank terminal to paste it into. The command is
// never executed for the user, so nothing here becomes a process argument.
export function handOffDownloadedPackage(packageType) {
  return async (files) => {
    const target = stagedInstallFile(files);
    const command = packageInstallCommand(packageType, target);
    clipboard.writeText(command);
    return { command, terminalOpened: await openBlankTerminal() };
  };
}

function setState(patch) {
  state = { ...state, ...patch };
  try {
    win?.webContents?.send("update:state", state);
  } catch {
    /* window gone */
  }
}

// The updater changes THIS app: only the local server's UI may drive it.
const { localOnly } = localOriginModule;

export function registerUpdaterIpc() {
  ipcMain.handle("update:get-state", localOnly("update:get-state", () => state));
  ipcMain.handle("update:check", localOnly("update:check", () => manualCheck()));
  ipcMain.handle("update:download", localOnly("update:download", () => active?.download()));
  ipcMain.handle("update:install", localOnly("update:install", () => active?.install()));
}

// A check the user asked for is never silent: the card shows "Checking
// GitHub…" while it runs, and "up to date" (checkedAt) when it finds nothing.
async function manualCheck() {
  if (!active) return;
  setState({ manualCheckAt: Date.now(), checkedAt: undefined });
  await active.check(true);
  if (state.status === "idle") setState({ checkedAt: Date.now() });
}

// macOS keeps the process (and updater) alive after its window closes.
// Retarget broadcasts on every window creation without adding more timers
// or event listeners to the process-wide updater.
export function attachUpdaterWindow(mainWindow) {
  win = mainWindow;
}

export function startUpdater() {
  // Running from source, and ASTER Dev, which is rebuilt rather than updated
  // (a release would replace the installed app): leave the banner dormant.
  if (!app.isPackaged || CHANNEL.id === "dev") {
    updaterCoordinator = null;
    active = null;
    setState({ status: "idle" });
    return;
  }
  if (process.platform === "darwin") {
    // Squirrel.Mac rejects every in-place update of an ad-hoc build, so do
    // not even try: offer the release dmg or a build from the local clone.
    return developerIdSigned().then((signed) => {
      if (signed) return startCoordinator();
      active = manualUpdater();
      setState({ installMode: undefined });
      scheduleChecks();
    });
  }
  return startCoordinator();
}

function startCoordinator() {
  try {
    ({ autoUpdater } = require("./vendor/electron-updater.cjs"));
  } catch {
    updaterCoordinator = null;
    active = null;
    setState({ status: "error", message: "updater unavailable" });
    return;
  }
  autoUpdater.autoDownload = false; // button-driven download
  // Squirrel.Mac has a second, native staging pass after the ZIP download.
  // Start it immediately so "Restart to update" never has to begin that slow
  // pass and wait indefinitely. Windows keeps the explicit installer click.
  autoUpdater.autoInstallOnAppQuit = process.platform === "darwin";
  autoUpdater.logger = updaterLogger();

  // Broadcast the install flavour before the first check so the banner never
  // offers a restart it cannot deliver.
  const packageType = linuxPackageType({ readMarker: (file) => (existsSync(file) ? readFileSync(file, "utf8") : null) });
  const handOff = HAND_OFF_TYPES.has(packageType);
  setState({ installMode: handOff ? "handoff" : "restart" });
  updaterCoordinator = createUpdaterCoordinator(autoUpdater, coordinatorState, {
    handOffInstall: handOff ? handOffDownloadedPackage(packageType) : null,
    nativeStaging: process.platform === "darwin",
  });
  active = updaterCoordinator;
  scheduleChecks();
}

// first check 10s after launch (let the app settle), then hourly — both
// silent on failure, hence the arrow: a bare `check` would receive the
// timer's argument as `manual` and start reporting errors again.
function scheduleChecks() {
  setTimeout(() => void active?.check(), 10_000).unref?.();
  setInterval(() => void active?.check(), 60 * 60 * 1000).unref?.();
}

// If Squirrel.Mac still refuses a signed build's update, fall back to the
// release dmg rather than leave the user with an error and no way forward.
let dmgFallbackTried = false;
function coordinatorState(patch) {
  setState(patch);
  if (process.platform !== "darwin" || patch.status !== "error" || dmgFallbackTried) return;
  dmgFallbackTried = true;
  const fallback = manualUpdater({ sourceBuilds: false });
  void fallback.check(true).then(() => {
    if (fallback.current()) active = fallback;
  });
}

function bundlePath() {
  // …/ASTER.app/Contents/MacOS/ASTER → …/ASTER.app
  return join(app.getPath("exe"), "..", "..", "..");
}

/** codesign writes its details to stderr; any failure reads as unsigned. */
function developerIdSigned() {
  return new Promise((resolve) => {
    execFile("codesign", ["-dv", "--verbose=2", bundlePath()], { encoding: "utf8", timeout: 10_000 }, (_error, stdout, stderr) => {
      resolve(isDeveloperIdSigned(`${stderr ?? ""}${stdout ?? ""}`));
    });
  });
}

function manualUpdater({ sourceBuilds = true } = {}) {
  const logger = updaterLogger();
  const running = bundlePath();
  const target = running.startsWith("/Applications/") ? running : "/Applications/ASTER.app";
  const git = (cwd, args) => runCommand("git", args, { cwd });
  return createManualUpdater({
    setState,
    currentVersion: app.getVersion(),
    arch: process.arch === "arm64" ? "arm64" : "x64",
    buildCommit: readBuildCommit(app.getAppPath()),
    git,
    ...(sourceBuilds ? {} : { findClone: async () => null }),
    runStep: (step, dir) => runCommand(step.command, step.args, { cwd: dir, log: (text) => logger.debug(text.trimEnd()) }),
    swap: (built) => swapApplication(built, target, {
      copy: (from, to) => runCommand("ditto", [from, to]),
      verify: (path) => runCommand("codesign", ["--verify", "--deep", "--strict", path]),
    }),
    download: downloadToFile,
    openPath: async (path) => {
      const error = await shell.openPath(path);
      if (error) throw new Error(error);
    },
    // app.quit runs the before-quit cleanup, which stops the profile server
    // and waits for it before the process exits.
    restart: () => {
      app.relaunch();
      app.quit();
    },
    log: (message) => logger.info(message),
  });
}
