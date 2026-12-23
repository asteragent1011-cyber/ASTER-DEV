// Reads credentials that a build under the old "openmausbot" app name saved.
// Electron's safeStorage keeps its key in a Keychain item named after the app
// ("openmausbot Safe Storage"), so after the rename safeStorage holds a new,
// empty key. On macOS the old blobs are Chromium's "v10" format:
// AES-128-CBC with an IV of 16 spaces and a key of
// PBKDF2-HMAC-SHA1(Keychain password, "saltysalt", 1003 rounds, 16 bytes).
import { execFile } from "node:child_process";
import { createDecipheriv, pbkdf2Sync } from "node:crypto";

const V10 = Buffer.from("v10", "latin1");

export function legacyKey(password) {
  return pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
}

/** Plaintext of a v10 blob, or a thrown error when it is not one or the key is wrong. */
export function decryptV10(blob, key) {
  if (!blob.subarray(0, V10.length).equals(V10)) throw new Error("not a v10 safeStorage blob");
  const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
  return Buffer.concat([decipher.update(blob.subarray(V10.length)), decipher.final()]).toString("utf8");
}

/** The old app's Keychain password, or null when it is missing or access is refused. */
export function readKeychainPassword(appName, run = execFile) {
  const args = ["find-generic-password", "-w", "-s", `${appName} Safe Storage`, "-a", `${appName} Key`];
  return new Promise((resolve) => {
    run("/usr/bin/security", args, { timeout: 120_000 }, (error, stdout) => {
      const password = String(stdout ?? "").replace(/\n$/, "");
      resolve(error || !password ? null : password);
    });
  });
}
