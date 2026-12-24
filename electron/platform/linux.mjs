// Linux behaviour of the desktop shell. Same shape as mac.mjs and win.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
import { posix } from "node:path";
import { withPosixDirs } from "../host-path.mjs";
import { posixFiles, posixTerminal } from "./posix.mjs";
import { HAND_OFF_PACKAGE_TYPES, linuxPackageType } from "../package-install-command.mjs";

const HAND_OFF_TYPES = new Set(HAND_OFF_PACKAGE_TYPES);

export function createLinuxPlatform(system = {}) {
  return {
    id: "linux",
    name: "Linux",
    companionPlatform: "linux",
    updater: {
      canUpdateInPlace: async () => true,
      stagesOnDownload: false,
      // A system package (.deb, .rpm, pacman) is the distro's to install, so
      // the updater hands the person the command; an AppImage replaces itself.
      installMode: () => {
        const packageType = linuxPackageType({
          resourcesPath: system.resourcesPath(),
          appImage: system.env().APPIMAGE,
          readMarker: system.readMarker,
        });
        return { mode: HAND_OFF_TYPES.has(packageType) ? "handoff" : "restart", packageType };
      },
      fallsBackToDmg: false,
    },
    paths: {
      // A desktop-launched app may lack the user's ~/.local/bin (claude,
      // kiro-cli) and /usr/local/bin.
      withHostBinDirs: (current, home) => withPosixDirs(current, [posix.join(home, ".local", "bin"), "/usr/local/bin"]),
      homeAliases: () => [],
      // Logs live inside the user-data folder, which is carried over whole.
      legacyLogsFolder: () => null,
    },
    files: {
      ...posixFiles(system.fs),
      copyTree: (from, to, fs) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true }),
    },
    credentials: {
      // Only the Mac build sealed credentials with an app-named key.
      legacyDecrypt: () => null,
    },
    window: {
      // Before Electron is ready. GNOME groups the window with its installed
      // desktop entry only when both identities match. Ubuntu also uses
      // Chromium's software renderer: the supported machine reproduced two
      // NVIDIA/libGLES GPU-process crashes that left an invisible focused
      // window intercepting input. This app is not graphics-heavy, so
      // reliability wins.
      prepareApp: (app) => {
        app.disableHardwareAcceleration();
        app.setDesktopName("com.aster.app.desktop");
      },
      chromeOptions: () => ({ autoHideMenuBar: true }),
      waitsForSkinSync: false,
      hasAppMenu: false,
      hasTray: false,
      showUnread: ({ app, count }) => app.setBadgeCount(count),
      setDockIcon: () => {},
      quitsWithLastWindow: true,
    },
    speech: {
      // The speech helpers are macOS apps; the renderer uses its own speech.
      unsupportedReason: () => "unsupported-platform",
      parakeetUnsupportedReason: () => "unsupported-platform",
    },
    computerUse: {
      runtime: "linux-supervised",
      driverExecutable: "cua-driver",
      sdkLibrary: "",
      driverCandidates: () => [],
      backgroundDriver: () => null,
      alwaysEmbedded: false,
      adoptsStandaloneDaemon: false,
      requestsPermissions: false,
      relaunchesForPermissions: false,
    },
    screen: {
      handlesDisplayMedia: true,
      // X11 or Wayland, from the session.
      captureHost: (session) => session,
      // X11 lists every monitor as one screen; pick the primary display's.
      usesPrimaryDisplay: (host) => host === "x11",
      servesFrames: false,
    },
    terminal: {
      ...posixTerminal("/bin/bash"),
      // The first terminal emulator that starts.
      openBlank: async (launch) => {
        for (const terminal of ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"]) {
          if (await launch(terminal, [], undefined)) return true;
        }
        return false;
      },
    },
  };
}
