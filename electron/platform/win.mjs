// Windows behaviour of the desktop shell. Same shape as mac.mjs and linux.mjs
// (platform.test.mjs); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
export function createWindowsPlatform(system = {}) {
  void system;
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
  };
}
