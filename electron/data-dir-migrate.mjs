// The default data folder moved from ~/.openmausbot (and before that
// ~/.opengrokbot) to ~/.aster. Plain ESM so Electron's main process and the
// TypeScript harness server move it the same way, before anything opens a file
// inside it.
//
// The move is one rename on the same disk: bots, transcripts, config and keys
// carry over unchanged. Paths already written into old transcripts, bots.json
// and agent workspaces still name ~/.openmausbot, so that name is left behind
// as a link to the new folder rather than as a second, empty data folder.
import { existsSync, lstatSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";

export const DATA_DIR_NAME = ".aster";
/** Newest first: the first one found is the one that moves. */
export const LEGACY_DATA_DIR_NAMES = [".openmausbot", ".opengrokbot"];
/** Linked to the new folder after a move, for paths saved under the old name. */
const LINKED_LEGACY_NAME = ".openmausbot";

/** ASTER_DATA_DIR_NAME names another app's folder (electron/app-channel.mjs). */
export function defaultDataDir(home) {
  return join(home, process.env.ASTER_DATA_DIR_NAME || DATA_DIR_NAME);
}

function isRealDirectory(path) {
  try {
    const stats = lstatSync(path);
    return stats.isDirectory() && !stats.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Move the newest legacy folder to `dataDir` when `dataDir` does not exist yet.
 * Returns what happened, for logs and tests:
 *   "none"    nothing to move (fresh install, or already moved)
 *   "moved"   renamed, and the old name now links to the new folder
 *   "moved-unlinked"  renamed, but the link could not be made
 *   "failed"  the rename failed (cross-device, busy); the legacy data is
 *             untouched and the caller falls through to a fresh folder, the
 *             same as the earlier ~/.opengrokbot migration
 */
export function migrateLegacyDataDir(dataDir, legacyDirs, options = {}) {
  const platform = options.platform ?? process.platform;
  const fs = { existsSync, renameSync, symlinkSync, isRealDirectory, ...options.fs };
  if (fs.existsSync(dataDir)) return "none";
  const legacy = legacyDirs.find((dir) => fs.isRealDirectory(dir));
  if (!legacy) return "none";
  try {
    fs.renameSync(legacy, dataDir);
  } catch {
    return "failed";
  }
  const linkName = options.linkName ?? LINKED_LEGACY_NAME;
  if (!legacy.endsWith(linkName)) return "moved";
  try {
    // A junction needs no privilege on Windows; elsewhere a plain dir link.
    fs.symlinkSync(dataDir, legacy, platform === "win32" ? "junction" : "dir");
    return "moved";
  } catch {
    return "moved-unlinked";
  }
}

/** The legacy folders under `home`, newest first. They hold the installed
 * app's data, so an app with its own folder name has none to move. */
export function legacyDataDirs(home) {
  if (process.env.ASTER_DATA_DIR_NAME) return [];
  return LEGACY_DATA_DIR_NAMES.map((name) => join(home, name));
}
