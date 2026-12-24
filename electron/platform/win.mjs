// Windows behaviour of the desktop shell. Same shape as mac.mjs and linux.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
import * as nodeFs from "node:fs";
import { join } from "node:path";

export function createWindowsPlatform(system = {}) {
  return {
    id: "win32",
    name: "Windows",
    companionPlatform: "windows",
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
      hasPosixModes: false,
      // Node reports synthetic, non-matching uid values for Windows directory
      // stats and os.userInfo(). ACLs on Electron's per-user data directory
      // are the ownership boundary there; a Unix uid comparison would reject
      // every valid Windows runtime directory.
      ownerUid: () => undefined,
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
    computerUse: {
      runtime: "embedded",
      driverExecutable: "cua-driver.exe",
      sdkLibrary: "cua_driver_sdk.dll",
      // From source: the staged build first, then where cua-driver installs
      // itself under the user profile (the packages directory holds the
      // versioned releases; the installer's own folder is the fallback).
      // `home` and `appPath` are getters: only this platform reads them.
      driverCandidates: ({ home, appPath }) => [
        join(appPath(), "dist-native", "cua-win32-x64", "cua-driver.exe"),
        join(home(), ".cua-driver", "packages", "current", "cua-driver.exe"),
        join(home(), "AppData", "Local", "Programs", "CuaDriver", "cua-driver.exe"),
      ],
      backgroundDriver: () => "cua-driver-background.exe",
      // Always the host-owned embedded driver, never an unrelated daemon on
      // the shared pipe.
      alwaysEmbedded: true,
      adoptsStandaloneDaemon: false,
      requestsPermissions: false,
      relaunchesForPermissions: false,
    },
    screen: {
      handlesDisplayMedia: false,
      captureHost: (session) => session,
      usesPrimaryDisplay: () => false,
      servesFrames: false,
    },
    terminal: {
      defaultShell: (env) => ({ file: env.ASTER_IDE_SHELL || "powershell.exe", args: ["-NoLogo"] }),
      pipeShellArgs: () => ["-NoLogo", "-NoExit", "-Command", "-"],
      hasPtySpawnHelper: false,
      killProcessTree: (child, spawn = system.spawn) => {
        const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        killer.on("error", () => child.kill());
      },
      // Windows PowerShell searches registered third-party modules before its
      // own cmdlets. On a cold machine even `echo` can spend the entire
      // deadline discovering Write-Output. Prioritize built-ins after startup
      // constructs the path, preserving every existing module location. A
      // child CLI executes the original text unchanged: a ScriptBlock wrapper
      // loses native failure status. The process-tree kill covers both shells.
      sharedShell: (command) => ({
        file: "powershell.exe",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `$env:PSModulePath = "$PSHOME\\Modules;$env:PSModulePath"; & "$PSHOME\\powershell.exe" -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand '${Buffer.from(command, "utf16le").toString("base64")}'; exit $LASTEXITCODE`,
        ],
        detached: false,
      }),
      // Launched directly, PowerShell's stdin and stdout are pipes to this
      // app, and from the windowless app it gets no visible window: the app
      // reports a terminal nobody can see or type into. A hidden PowerShell
      // hands the real one to Start-Process, which gives it a console window
      // of its own. The command is fixed text.
      openBlank: (launch) =>
        launch("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Start-Process powershell.exe"], { windowsHide: true }),
    },
  };
}
