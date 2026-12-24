// Linux behaviour of the desktop shell. Same shape as mac.mjs and win.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
import { posix } from "node:path";
import { withPosixDirs } from "../host-path.mjs";
import { posixFiles } from "./posix.mjs";
import { HAND_OFF_PACKAGE_TYPES, linuxPackageType } from "../package-install-command.mjs";

const HAND_OFF_TYPES = new Set(HAND_OFF_PACKAGE_TYPES);

export function createLinuxPlatform(system = {}) {
  return {
    id: "linux",
    name: "Linux",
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
  };
}
