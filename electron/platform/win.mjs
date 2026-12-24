// Windows behaviour of the desktop shell. Same shape as mac.mjs and linux.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
import * as nodeFs from "node:fs";

export function createWindowsPlatform(system = {}) {
  return {
    id: "win32",
    name: "Windows",
    updater: {
      canUpdateInPlace: async () => true,
      // The NSIS installer runs only when the person clicks to install.
      stagesOnDownload: false,
      installMode: () => ({ mode: "restart", packageType: null }),
      fallsBackToDmg: false,
    },
    paths: {
      // A Windows PATH is left as it is: installers add their own folders.
      withHostBinDirs: (current) => current ?? "",
      homeAliases: () => [],
      // Logs live inside the user-data folder, which is carried over whole.
      legacyLogsFolder: () => null,
    },
    files: {
      // NTFS has no O_NOFOLLOW and no POSIX modes; O_EXCL still makes a first
      // creation race-safe.
      noFollowFlag: 0,
      restrictToOwner: () => {},
      writePrivateFile: (path, content) => (system.fs ?? nodeFs).writeFileSync(path, content, { mode: 0o600 }),
      copyTree: (from, to, fs) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true }),
    },
    credentials: {
      // Only the Mac build sealed credentials with an app-named key.
      legacyDecrypt: () => null,
    },
    window: {
      prepareApp: () => {},
      // No native title bar: without a titleBarOverlay the caption buttons go
      // too, so the renderer draws them (WindowCaptionButtons.tsx) with the
      // app's own colours and hover states, which the overlay API cannot style.
      chromeOptions: () => ({ autoHideMenuBar: true, titleBarStyle: "hidden" }),
      // The window stays hidden until the renderer has applied the skin, so it
      // never flashes the default colours.
      waitsForSkinSync: true,
      hasAppMenu: false,
      // A tray icon; closing the main window hides it there.
      hasTray: true,
      // The taskbar has no badge count: an overlay icon, and words for screen
      // readers.
      showUnread: ({ window, count, overlayIcon }) => {
        if (!window || window.isDestroyed()) return;
        const icon = overlayIcon();
        window.setOverlayIcon(
          count > 0 && !icon.isEmpty() ? icon : null,
          count > 0 ? `${count} unread conversation${count === 1 ? "" : "s"}` : "No unread conversations",
        );
      },
      setDockIcon: () => {},
      quitsWithLastWindow: true,
    },
    speech: {
      // The speech helpers are macOS apps; the renderer uses its own speech.
      unsupportedReason: () => "unsupported-platform",
      parakeetUnsupportedReason: () => "unsupported-platform",
    },
  };
}
