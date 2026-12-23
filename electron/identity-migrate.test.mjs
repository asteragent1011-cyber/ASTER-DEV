import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LEGACY_CREDENTIALS, MIGRATED_MARKER, convertLegacyCredentials, migrateIdentityFolders } from "./identity-migrate.mjs";

const dirs = [];
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aster-identity-")); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

const oldFolder = (root) => {
  const from = path.join(root, "openmausbot");
  fs.mkdirSync(path.join(from, "Local Storage"), { recursive: true });
  fs.writeFileSync(path.join(from, "window-state.json"), "{}");
  fs.writeFileSync(path.join(from, "Local Storage", "leveldb"), "data");
  fs.writeFileSync(path.join(from, "credentials.bin"), "v10sealed");
  fs.writeFileSync(path.join(from, "SingletonLock"), "");
  return from;
};

describe("migrateIdentityFolders", () => {
  it("copies the old user data once, keeps the old folder and parks credentials for conversion", () => {
    const root = temp();
    const from = oldFolder(root);
    const to = path.join(root, "aster");
    const result = migrateIdentityFolders({ fromUserData: from, toUserData: to });
    expect(result.copied.sort()).toEqual(["Local Storage", "credentials.bin", "window-state.json"]);
    expect(fs.readFileSync(path.join(to, "Local Storage", "leveldb"), "utf8")).toBe("data");
    expect(fs.readFileSync(path.join(to, LEGACY_CREDENTIALS), "utf8")).toBe("v10sealed");
    expect(fs.existsSync(path.join(to, "credentials.bin"))).toBe(false);
    expect(fs.existsSync(path.join(to, "SingletonLock"))).toBe(false);
    expect(fs.existsSync(path.join(to, MIGRATED_MARKER))).toBe(true);
    expect(fs.existsSync(path.join(from, "credentials.bin"))).toBe(true);
    // a file deleted after the move is not brought back by the next launch
    fs.rmSync(path.join(to, "window-state.json"));
    expect(migrateIdentityFolders({ fromUserData: from, toUserData: to }).copied).toEqual([]);
    expect(fs.existsSync(path.join(to, "window-state.json"))).toBe(false);
  });

  it("never overwrites what the new folder already holds", () => {
    const root = temp();
    const from = oldFolder(root);
    const to = path.join(root, "aster");
    fs.mkdirSync(to);
    fs.writeFileSync(path.join(to, "window-state.json"), "new");
    fs.writeFileSync(path.join(to, "credentials.bin"), "newer");
    const result = migrateIdentityFolders({ fromUserData: from, toUserData: to });
    expect(result.copied).toEqual(["Local Storage"]);
    expect(fs.readFileSync(path.join(to, "window-state.json"), "utf8")).toBe("new");
    expect(fs.existsSync(path.join(to, LEGACY_CREDENTIALS))).toBe(false);
  });

  it("moves the old logs folder when the new one does not exist yet", () => {
    const root = temp();
    const fromLogs = path.join(root, "Logs", "openmausbot");
    const toLogs = path.join(root, "Logs", "aster");
    fs.mkdirSync(fromLogs, { recursive: true });
    fs.writeFileSync(path.join(fromLogs, "server.log"), "old");
    const result = migrateIdentityFolders({ fromUserData: path.join(root, "none"), toUserData: path.join(root, "aster"), fromLogs, toLogs });
    expect(result.logsMoved).toBe(true);
    expect(fs.readFileSync(path.join(toLogs, "server.log"), "utf8")).toBe("old");
    expect(fs.existsSync(fromLogs)).toBe(false);
  });

  it("moves the old logs folder into the empty one Electron creates for app.getPath(\"logs\")", () => {
    const root = temp();
    const fromLogs = path.join(root, "Logs", "openmausbot");
    const toLogs = path.join(root, "Logs", "aster");
    fs.mkdirSync(fromLogs, { recursive: true });
    fs.mkdirSync(toLogs, { recursive: true });
    fs.writeFileSync(path.join(fromLogs, "server.log"), "old");
    const result = migrateIdentityFolders({ fromUserData: path.join(root, "none"), toUserData: path.join(root, "aster"), fromLogs, toLogs });
    expect(result.logsMoved).toBe(true);
    expect(fs.readFileSync(path.join(toLogs, "server.log"), "utf8")).toBe("old");
    expect(fs.existsSync(fromLogs)).toBe(false);
  });

  it("leaves both logs folders alone when the new one already has logs", () => {
    const root = temp();
    const fromLogs = path.join(root, "Logs", "openmausbot");
    const toLogs = path.join(root, "Logs", "aster");
    fs.mkdirSync(fromLogs, { recursive: true });
    fs.mkdirSync(toLogs, { recursive: true });
    fs.writeFileSync(path.join(fromLogs, "server.log"), "old");
    fs.writeFileSync(path.join(toLogs, "server.log"), "new");
    const result = migrateIdentityFolders({ fromUserData: path.join(root, "none"), toUserData: path.join(root, "aster"), fromLogs, toLogs });
    expect(result.logsMoved).toBe(false);
    expect(fs.readFileSync(path.join(toLogs, "server.log"), "utf8")).toBe("new");
    expect(fs.readFileSync(path.join(fromLogs, "server.log"), "utf8")).toBe("old");
  });

  it("does nothing on a fresh install", () => {
    const root = temp();
    expect(migrateIdentityFolders({ fromUserData: path.join(root, "openmausbot"), toUserData: path.join(root, "aster") })).toEqual({ copied: [], logsMoved: false });
    expect(fs.existsSync(path.join(root, "aster"))).toBe(false);
  });
});

describe("convertLegacyCredentials", () => {
  const encrypt = async (text) => Buffer.from(`new:${text}`);

  it("reseals credentials the old Keychain key can read", async () => {
    const dir = temp();
    fs.writeFileSync(path.join(dir, LEGACY_CREDENTIALS), "v10old");
    const result = await convertLegacyCredentials({
      userData: dir,
      decryptNative: async () => { throw new Error("wrong key"); },
      decryptLegacy: async () => '{"openaiApiKey":"sk-test"}',
      encrypt,
    });
    expect(result).toEqual({ status: "converted" });
    expect(fs.readFileSync(path.join(dir, "credentials.bin"), "utf8")).toBe('new:{"openaiApiKey":"sk-test"}');
    expect(fs.existsSync(path.join(dir, LEGACY_CREDENTIALS))).toBe(false);
  });

  it("uses the platform key when it still reads the copy", async () => {
    const dir = temp();
    fs.writeFileSync(path.join(dir, LEGACY_CREDENTIALS), "sealed");
    let askedKeychain = false;
    const result = await convertLegacyCredentials({ userData: dir, decryptNative: async () => "{}", decryptLegacy: async () => { askedKeychain = true; return "{}"; }, encrypt });
    expect(result.status).toBe("converted");
    expect(askedKeychain).toBe(false);
  });

  it("keeps the old copy for a later try when nothing can read it", async () => {
    const dir = temp();
    fs.writeFileSync(path.join(dir, LEGACY_CREDENTIALS), "sealed");
    const result = await convertLegacyCredentials({ userData: dir, decryptNative: async () => { throw new Error("no"); }, decryptLegacy: async () => null, encrypt });
    expect(result).toEqual({ status: "unreadable" });
    expect(fs.existsSync(path.join(dir, LEGACY_CREDENTIALS))).toBe(true);
    expect(fs.existsSync(path.join(dir, "credentials.bin"))).toBe(false);
  });

  it("refuses a decryption that is not the credential document", async () => {
    const dir = temp();
    fs.writeFileSync(path.join(dir, LEGACY_CREDENTIALS), "sealed");
    const result = await convertLegacyCredentials({ userData: dir, decryptNative: async () => "garbage", encrypt });
    expect(result.status).toBe("unreadable");
  });

  it("stops once new credentials were saved", async () => {
    const dir = temp();
    fs.writeFileSync(path.join(dir, LEGACY_CREDENTIALS), "sealed");
    fs.writeFileSync(path.join(dir, "credentials.bin"), "fresh");
    expect(await convertLegacyCredentials({ userData: dir, decryptNative: async () => "{}", encrypt })).toEqual({ status: "superseded" });
    expect(fs.readFileSync(path.join(dir, "credentials.bin"), "utf8")).toBe("fresh");
  });
});
