// macOS behaviour of the desktop shell. win.mjs and linux.mjs export the same
// shape (platform.test.mjs holds them to it); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
import { posix } from "node:path";
import { withPosixDirs } from "../host-path.mjs";
import { decryptV10, legacyKey, readKeychainPassword } from "../legacy-safe-storage.mjs";
import { isDeveloperIdSigned } from "../update-fallback.mjs";
import { posixFiles, posixTerminal } from "./posix.mjs";

const DATA_VOLUME = "/System/Volumes/Data";

export function createMacPlatform(system = {}) {
  return {
    id: "darwin",
    name: "macOS",
    // How the companion account service names this platform.
    companionPlatform: "darwin",
    updater: {
      // Squirrel.Mac replaces only a Developer ID–signed app; it rejects every
      // update of an ad-hoc build, which gets the release dmg instead.
      // codesign writes its details to stderr; any failure reads as unsigned.
      canUpdateInPlace: () =>
        new Promise((resolve) => {
          // …/ASTER.app/Contents/MacOS/ASTER → …/ASTER.app
          const bundle = posix.join(system.exePath(), "..", "..", "..");
          system.execFile("codesign", ["-dv", "--verbose=2", bundle], { encoding: "utf8", timeout: 10_000 }, (_error, stdout, stderr) => {
            resolve(isDeveloperIdSigned(`${stderr ?? ""}${stdout ?? ""}`));
          });
        }),
      // Squirrel.Mac has a second, native staging pass after the ZIP download.
      // Start it at once so "Restart to update" never has to begin that slow
      // pass and wait.
      stagesOnDownload: true,
      installMode: () => ({ mode: "restart", packageType: null }),
      // If Squirrel.Mac still refuses a signed build's update, offer the
      // release dmg rather than an error with no way forward.
      fallsBackToDmg: true,
    },
    paths: {
      // A Finder-launched app gets launchd's bare PATH; add the user's
      // ~/.local/bin (claude, kiro-cli) and Homebrew before anything spawns.
      withHostBinDirs: (current, home) => withPosixDirs(current, [posix.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"]),
      // The same home is reachable through a firmlink and under the data
      // volume, with different ancestors; both have to be walked.
      homeAliases: (home) => (home.startsWith(`${DATA_VOLUME}/`) ? [] : [posix.join(DATA_VOLUME, home)]),
      // Logs live in ~/Library/Logs/<app name>, outside the user-data folder,
      // so a rename has to move them separately.
      legacyLogsFolder: (logs, legacyAppName) => posix.join(posix.dirname(logs), legacyAppName),
    },
    files: {
      ...posixFiles(system.fs),
      // APFS clones: instant, and no extra space until a file changes. Links
      // stay links.
      copyTree: (from, to) => system.execFileSync("/bin/cp", ["-cRp", from, to]),
    },
    credentials: {
      // The old app's credentials.bin was sealed with its own Keychain item;
      // macOS asks once whether ASTER may read it.
      legacyDecrypt: (appName) => async (blob) => {
        const password = await readKeychainPassword(appName, system.execFile);
        return password == null ? null : decryptV10(blob, legacyKey(password));
      },
    },
    window: {
      prepareApp: () => {},
      // The traffic lights sit inside the app's own title bar.
      chromeOptions: () => ({ autoHideMenuBar: false, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 16 } }),
      waitsForSkinSync: false,
      // The menu bar's first menu is the app's own (About, Preferences, Quit).
      hasAppMenu: true,
      hasTray: false,
      showUnread: ({ app, count }) => app.setBadgeCount(count),
      setDockIcon: (app, icon) => app.dock.setIcon(icon),
      // The app stays in the Dock with no window open.
      quitsWithLastWindow: false,
    },
    speech: {
      // ASTER Speech.app (Apple Speech) and ASTER Dictation.app are macOS
      // helpers; null means native recognition can start.
      unsupportedReason: () => null,
      /** Why this Mac cannot run Parakeet, or null when it can. */
      parakeetUnsupportedReason: ({ arch, darwinRelease, helperPresent }) => {
        if (arch !== "arm64") return "needs-apple-silicon";
        // Darwin 23 is macOS 14, FluidAudio's floor.
        if (Number.parseInt(String(darwinRelease), 10) < 23) return "needs-macos-14";
        if (!helperPresent) return "helper-missing";
        return null;
      },
    },
    computerUse: {
      // How the driver runs: an embedded host the app owns, or (Linux) the
      // supervised X11 runtime.
      runtime: "embedded",
      driverExecutable: "cua-driver",
      sdkLibrary: "libcua_driver_sdk.dylib",
      // Where an installed driver lives when the app bundles none (a run from
      // source): CuaDriver.app.
      driverCandidates: () => ["/Applications/CuaDriver.app/Contents/MacOS/cua-driver"],
      // A packaged Windows app runs a separate windowless driver binary.
      backgroundDriver: () => null,
      // Embedded in a packaged app (TCC grants then name ASTER); from source
      // only when ASTER_CUA_EMBEDDED=1.
      alwaysEmbedded: false,
      // A dev machine's own CuaDriver.app daemon may be adopted, with its own
      // TCC identity.
      adoptsStandaloneDaemon: true,
      // Accessibility and Screen Recording are asked for from Electron main,
      // so macOS attributes them to ASTER.
      requestsPermissions: true,
      // macOS applies new Accessibility and Screen Recording grants only to a
      // relaunched app; the permission card offers the relaunch.
      relaunchesForPermissions: true,
    },
    screen: {
      // getDisplayMedia goes through the app's own picker.
      handlesDisplayMedia: true,
      captureHost: () => "darwin",
      usesPrimaryDisplay: () => false,
      // The local-control preview's frames come from the main process, so the
      // Screen Recording prompt names the app.
      servesFrames: true,
    },
    terminal: {
      ...posixTerminal("/bin/zsh"),
      // `launch` resolves once the launcher spawns or fails (terminal-launch.mjs).
      openBlank: (launch) => launch("osascript", ["-e", 'tell application "Terminal" to activate'], undefined),
    },
  };
}
