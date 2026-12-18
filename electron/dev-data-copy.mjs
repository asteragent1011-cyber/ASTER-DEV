// ASTER Dev keeps its own data folder (~/.aster-dev), so a build under test
// can never damage the installed app's bots and chats. To test against real
// data it starts from a copy of the installed app's folder: on its first
// launch, and again whenever "Copy Data from ASTER…" asks for one. The copy
// runs before Dev's server opens anything, while Dev holds its own lease; the
// installed app's folder is only read.
import { execFileSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { PATH_BEARING_FILES, PROFILES_DIR_NAME, readRegistry, registryPath, rewriteJsonPaths, writeRegistry } from "./profiles.mjs";

/** Left in Dev's folder by the menu item; the next launch copies. */
export const COPY_REQUEST = "copy-from-aster.request";
/** What the installed app keeps in its root besides the profiles. */
const ROOT_ENTRIES = ["shared-auth", "supabase.json"];
/** Per-process files that must not travel with a copy. */
const PROCESS_FILE = /(\.lease|\.reap-[^/]*|^\.aster-server-child)$/;

export function wantsReleaseCopy(devRoot, fs = nodeFs) {
  return !fs.existsSync(registryPath(devRoot)) || fs.existsSync(join(devRoot, COPY_REQUEST));
}

export function requestReleaseCopy(devRoot, fs = nodeFs) {
  fs.mkdirSync(devRoot, { recursive: true, mode: 0o700 });
  fs.writeFileSync(join(devRoot, COPY_REQUEST), `${new Date().toISOString()}\n`, { mode: 0o600 });
}

/** APFS clones on a Mac (instant, no extra space until a file changes);
 * a plain copy elsewhere. Links stay links. */
function cloneTree(from, to, fs) {
  if (process.platform === "darwin") execFileSync("/bin/cp", ["-cRp", from, to]);
  else fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
}

/**
 * Replace Dev's profiles with a copy of the installed app's. Absolute paths
 * in the copied JSON files are pointed at Dev's folder, so Dev's engines work
 * in Dev's copies of private folders, never in the installed app's.
 *
 * Returns "copied", or "nothing" when the installed app has no profiles yet
 * (Dev then starts fresh as before). The request is cleared either way.
 */
export function copyReleaseData({ from, to, aliases = [], fs = nodeFs, clone = cloneTree }) {
  const registry = readRegistry(from, fs);
  if (!registry) {
    fs.rmSync(join(to, COPY_REQUEST), { force: true });
    return "nothing";
  }
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  const staging = join(to, `${PROFILES_DIR_NAME}.copying`);
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { mode: 0o700 });
  const roots = [from, ...aliases];
  for (const { id } of registry.profiles) {
    const source = join(from, PROFILES_DIR_NAME, id);
    if (!fs.existsSync(source)) continue;
    const target = join(staging, id);
    clone(source, target, fs);
    for (const name of fs.readdirSync(target)) {
      if (PROCESS_FILE.test(name)) fs.rmSync(join(target, name), { recursive: true, force: true });
    }
    const final = join(to, PROFILES_DIR_NAME, id);
    for (const file of PATH_BEARING_FILES) {
      rewriteJsonPaths(join(target, file), roots.map((root) => join(root, PROFILES_DIR_NAME, id)), final, fs);
      rewriteJsonPaths(join(target, file), roots, to, fs);
    }
  }
  for (const name of ROOT_ENTRIES) {
    fs.rmSync(join(to, name), { recursive: true, force: true });
    if (fs.existsSync(join(from, name))) clone(join(from, name), join(to, name), fs);
  }
  // Swap in the copy, then write the registry last: a crash before this
  // point leaves the request in place, so the next launch starts over.
  const current = join(to, PROFILES_DIR_NAME);
  const replaced = join(to, `${PROFILES_DIR_NAME}.replaced`);
  fs.rmSync(replaced, { recursive: true, force: true });
  if (fs.existsSync(current)) fs.renameSync(current, replaced);
  fs.renameSync(staging, current);
  writeRegistry(to, registry, fs);
  fs.rmSync(replaced, { recursive: true, force: true });
  fs.rmSync(join(to, COPY_REQUEST), { force: true });
  return "copied";
}
