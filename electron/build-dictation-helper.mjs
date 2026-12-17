// Build ASTER Dictation.app: the on-device Parakeet dictation helper
// (electron/dictation-helper, a Swift package on FluidAudio). Like ASTER
// Speech it must be a real app bundle so macOS can read its microphone purpose
// string. Apple Silicon only: Parakeet's CoreML models need the Neural Engine,
// so there is no x86_64 slice and Intel Macs keep Apple Speech.
//
// The first build fetches FluidAudio from GitHub (pinned in Package.swift).
// The ~450 MB speech model is NOT bundled: the app downloads it on request
// (Settings → Dictation) into its own data folder.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const electronDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.dirname(electronDir);
const resourcesDir = path.join(electronDir, "resources");
export const dictationPackageDir = path.join(electronDir, "dictation-helper");

export const dictationHelperBundle = path.join(resourcesDir, "ASTER Dictation.app");
export const dictationHelperBinary = path.join(dictationHelperBundle, "Contents", "MacOS", "dictation-helper");

export function buildDictationHelper() {
  const swift = (args, timeout) => execFileSync("swift", args, { cwd: dictationPackageDir, timeout, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  swift(["build", "-c", "release", "--arch", "arm64"], 1_800_000);
  const binDir = swift(["build", "-c", "release", "--arch", "arm64", "--show-bin-path"], 120_000).trim();
  rmSync(dictationHelperBundle, { recursive: true, force: true });
  const contents = path.join(dictationHelperBundle, "Contents");
  mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  copyFileSync(path.join(resourcesDir, "dictation-helper-Info.plist"), path.join(contents, "Info.plist"));
  copyFileSync(path.join(binDir, "dictation-helper"), dictationHelperBinary);
  const archs = execFileSync("lipo", ["-archs", dictationHelperBinary], { timeout: 60_000 }).toString().trim();
  if (archs !== "arm64") throw new Error(`dictation helper should be arm64 only, built ${archs}`);
  // Drop the debug map: it lists this computer's build folders by full path.
  execFileSync("strip", ["-S", dictationHelperBinary], { stdio: "inherit", timeout: 60_000 });
  // Same ad-hoc development identity and audio entitlement as ASTER Speech;
  // electron-builder re-signs it inside a signed distribution.
  execFileSync(
    "codesign",
    [
      "--force", "--deep", "--sign", "-", "--options", "runtime",
      "--entitlements", path.join(projectDir, "build", "entitlements.mac.plist"),
      dictationHelperBundle,
    ],
    { stdio: "inherit", timeout: 30_000 },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildDictationHelper();
}
