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
    paths: {
      // A Windows PATH is left as it is: installers add their own folders.
      withHostBinDirs: (current) => current ?? "",
      homeAliases: () => [],
      // Logs live inside the user-data folder, which is carried over whole.
      legacyLogsFolder: () => null,
    },
    files: {
      copyTree: (from, to, fs) => fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true }),
    },
  };
}
