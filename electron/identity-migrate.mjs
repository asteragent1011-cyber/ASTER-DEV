// Moves the desktop app's own folders from its old "openmausbot" app name.
// Electron names the user-data folder, the macOS logs folder and the
// safeStorage Keychain item after the app, so renaming the app leaves all
// three behind. The old user-data folder is copied, not moved, so an older
// build still finds its data; credentials are converted separately because
// the copy cannot be read with the new key.
import fs from "node:fs";
import path from "node:path";

export const MIGRATED_MARKER = ".migrated-from-openmausbot";
export const LEGACY_CREDENTIALS = "credentials.openmausbot.bin";
// Chromium's single-instance files belong to whichever process made them.
const SKIP = new Set(["SingletonLock", "SingletonSocket", "SingletonCookie", "lockfile"]);

function isMissingOrEmpty(dir, fsApi) {
  return !fsApi.existsSync(dir) || fsApi.readdirSync(dir).length === 0;
}

/**
 * Copies the old user-data folder into the new one once, keeping anything the
 * new one already has, and moves the old macOS logs folder. credentials.bin
 * is copied as LEGACY_CREDENTIALS for convertLegacyCredentials.
 */
export function migrateIdentityFolders({ fromUserData, toUserData, fromLogs = null, toLogs = null, fsApi = fs }) {
  const result = { copied: [], logsMoved: false };
  // app.getPath("logs") creates the new folder on macOS, so an empty one
  // counts as not there yet.
  if (fromLogs && toLogs && fromLogs !== toLogs && fsApi.existsSync(fromLogs) && isMissingOrEmpty(toLogs, fsApi)) {
    fsApi.mkdirSync(path.dirname(toLogs), { recursive: true });
    if (fsApi.existsSync(toLogs)) fsApi.rmdirSync(toLogs);
    fsApi.renameSync(fromLogs, toLogs);
    result.logsMoved = true;
  }
  if (fromUserData === toUserData || !fsApi.existsSync(fromUserData)) return result;
  if (fsApi.existsSync(path.join(toUserData, MIGRATED_MARKER))) return result;
  fsApi.mkdirSync(toUserData, { recursive: true });
  for (const name of fsApi.readdirSync(fromUserData)) {
    if (SKIP.has(name)) continue;
    const target = path.join(toUserData, name === "credentials.bin" ? LEGACY_CREDENTIALS : name);
    if (fsApi.existsSync(target) || (name === "credentials.bin" && fsApi.existsSync(path.join(toUserData, name)))) continue;
    fsApi.cpSync(path.join(fromUserData, name), target, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
    result.copied.push(name);
  }
  fsApi.writeFileSync(path.join(toUserData, MIGRATED_MARKER), JSON.stringify({ from: fromUserData, at: new Date().toISOString() }) + "\n");
  return result;
}

/**
 * Turns LEGACY_CREDENTIALS into credentials.bin sealed with the new key. Tries
 * the platform key first (Windows keeps it in the copied Local State), then
 * the old macOS Keychain item. Leaves the legacy file in place on failure so
 * a later launch can try again, and stops once credentials.bin exists.
 */
export async function convertLegacyCredentials({ userData, decryptNative, decryptLegacy, encrypt, fsApi = fs }) {
  const legacy = path.join(userData, LEGACY_CREDENTIALS);
  const file = path.join(userData, "credentials.bin");
  if (!fsApi.existsSync(legacy)) return { status: "none" };
  if (fsApi.existsSync(file)) return { status: "superseded" };
  const blob = fsApi.readFileSync(legacy);
  let plaintext = null;
  for (const decrypt of [decryptNative, decryptLegacy]) {
    if (!decrypt) continue;
    try {
      const candidate = await decrypt(blob);
      if (candidate != null) JSON.parse(candidate);
      plaintext = candidate;
    } catch {
      plaintext = null;
    }
    if (plaintext != null) break;
  }
  if (plaintext == null) return { status: "unreadable" };
  const temporary = `${file}.${process.pid}.tmp`;
  fsApi.writeFileSync(temporary, await encrypt(plaintext), { mode: 0o600 });
  fsApi.renameSync(temporary, file);
  fsApi.rmSync(legacy, { force: true });
  return { status: "converted" };
}
