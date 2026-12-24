// Linux behaviour of the desktop shell. Same shape as mac.mjs and win.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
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
  };
}
