// macOS behaviour of the desktop shell. win.mjs and linux.mjs export the same
// shape (platform.test.mjs holds them to it); index.mjs picks one at startup.
//
// `system` carries every call that touches the machine, so this file runs and
// is tested on any OS. index.mjs passes the real ones.
import { join } from "node:path";
import { isDeveloperIdSigned } from "../update-fallback.mjs";

export function createMacPlatform(system = {}) {
  return {
    id: "darwin",
    name: "macOS",
    updater: {
      // Squirrel.Mac replaces only a Developer ID–signed app; it rejects every
      // update of an ad-hoc build, which gets the release dmg instead.
      // codesign writes its details to stderr; any failure reads as unsigned.
      canUpdateInPlace: () =>
        new Promise((resolve) => {
          // …/ASTER.app/Contents/MacOS/ASTER → …/ASTER.app
          const bundle = join(system.exePath(), "..", "..", "..");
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
  };
}
