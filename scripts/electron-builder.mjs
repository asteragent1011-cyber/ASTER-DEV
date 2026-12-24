// Runs electron-builder for a build from the ASTER-DEV source. Such a build
// is "ASTER Dev" (its own app id, name, folders and installer), so it can
// never install over, or be mistaken for, the released ASTER. Only the
// release pipeline sets ASTER_RELEASE_BUILD=1 to build ASTER itself
// (scripts/publish-release.mjs, .github/workflows/release.yml and
// package-win.yml).
//
//   node scripts/electron-builder.mjs --win --publish never
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const RELEASE_BUILD_ENV = "ASTER_RELEASE_BUILD";
export const DEV_CONFIG = "electron-builder.dev.mjs";
export const DEV_OUTPUT_DIR = "release-dev";

export function isReleaseBuild(env = process.env) {
  return env[RELEASE_BUILD_ENV] === "1";
}

/** electron-builder's arguments: the caller's, plus ASTER Dev's config and
 * output folder unless this is a release build. */
export function builderArgs(argv, env = process.env) {
  return isReleaseBuild(env) ? [...argv] : [...argv, "--config", DEV_CONFIG, `-c.directories.output=${DEV_OUTPUT_DIR}`];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = builderArgs(process.argv.slice(2));
  console.log(isReleaseBuild() ? "Building ASTER (release)." : `Building ASTER Dev into ${DEV_OUTPUT_DIR}/ (set ${RELEASE_BUILD_ENV}=1 for the release app).`);
  // pnpm puts node_modules/.bin on PATH; Windows needs a shell to run its .cmd shim.
  const result = spawnSync("electron-builder", args, { stdio: "inherit", shell: process.platform === "win32" });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
