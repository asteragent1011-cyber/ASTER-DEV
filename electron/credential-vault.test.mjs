import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCredentialVault } from "./credential-vault.mjs";

// Stands in for safeStorage: reversible, and recognisable on disk.
const fakeEncryption = ({ available = true, readable = true } = {}) => ({
  isAvailable: async () => available,
  encrypt: async (text) => Buffer.from(`sealed:${text}`),
  decrypt: async (blob) => {
    if (!readable) throw new Error("keychain busy");
    const text = blob.toString();
    if (!text.startsWith("sealed:")) throw new Error("not ours");
    return text.slice("sealed:".length);
  },
});

let dir;
let file;
let configPath;
let logs;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "aster-vault-"));
  file = join(dir, "userData", "credentials.bin");
  configPath = join(dir, "config.json");
  logs = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const vault = (encryption = fakeEncryption()) =>
  createCredentialVault({ file, encryption, log: (line) => logs.push(line), sleep: async () => {} });
const onDisk = () => JSON.parse(readFileSync(file, "utf8").slice("sealed:".length));
const seal = (credentials) => {
  const opened = vault();
  return opened.open().then(() => opened.update(() => credentials));
};
const writeConfig = (config) => writeFileSync(configPath, JSON.stringify(config));
const readConfig = () => JSON.parse(readFileSync(configPath, "utf8"));

describe("credential vault", () => {
  it("reads {} and refuses writes until it is opened", async () => {
    const closed = vault();
    expect(closed.read()).toEqual({});
    const pending = closed.update(() => ({ xaiApiKey: "x" }));
    expect(pending).toBeInstanceOf(Promise);
    await expect(pending).rejects.toThrow("Secure credentials are not ready");
    expect(existsSync(file)).toBe(false);
  });

  it("persists a patch encrypted and owner-only, and reads it back after a relaunch", async () => {
    const first = vault();
    await first.open();
    expect(first.unavailable).toBe(false);
    await first.update((credentials) => ({ ...credentials, xaiApiKey: "xai-1" }));
    expect(first.read()).toEqual({ xaiApiKey: "xai-1" });
    expect(readFileSync(file, "utf8")).toMatch(/^sealed:/);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);

    const relaunched = vault();
    await relaunched.open();
    expect(relaunched.read()).toEqual({ xaiApiKey: "xai-1" });
  });

  it("hands out copies, so a caller cannot change the saved keys in place", async () => {
    await seal({ xaiApiKey: "xai-1" });
    const opened = vault();
    await opened.open();
    opened.read().xaiApiKey = "tampered";
    expect(opened.read()).toEqual({ xaiApiKey: "xai-1" });
  });

  it("restores the previous keys on disk when the server rejects a change", async () => {
    await seal({ xaiApiKey: "xai-1" });
    const opened = vault();
    await opened.open();
    await expect(
      opened.update(
        (credentials) => ({ ...credentials, xaiApiKey: "xai-2" }),
        async () => {
          throw new Error("server said no");
        },
      ),
    ).rejects.toThrow("server said no");
    expect(opened.read()).toEqual({ xaiApiKey: "xai-1" });
    expect(onDisk()).toEqual({ xaiApiKey: "xai-1" });
  });

  it("carries legacy keys over before it reads the file", async () => {
    const order = [];
    const opened = createCredentialVault({
      file,
      encryption: fakeEncryption(),
      beforeOpen: async () => {
        order.push("convert");
        await seal({ composioApiKey: "ak_old" });
      },
      sleep: async () => {},
    });
    await opened.open();
    expect(opened.read()).toEqual({ composioApiKey: "ak_old" });
    expect(order).toEqual(["convert"]);
  });

  it("drops the orphaned AssemblyAI key when it opens", async () => {
    await seal({ assemblyAiApiKey: "aai", xaiApiKey: "xai-1" });
    const opened = vault();
    await opened.open();
    expect(opened.read()).toEqual({ xaiApiKey: "xai-1" });
    expect(onDisk()).toEqual({ xaiApiKey: "xai-1" });
  });

  describe("when the store cannot be read this launch", () => {
    it("reads {} but never writes over the file it could not read", async () => {
      await seal({ xaiApiKey: "xai-1" });
      const before = readFileSync(file);
      const opened = vault(fakeEncryption({ readable: false }));
      await opened.open();
      expect(opened.unavailable).toBe(true);
      expect(opened.read()).toEqual({});
      expect(logs.join("\n")).toMatch(/credential store unreadable after retries/);
      await expect(opened.update(() => ({ xaiApiKey: "xai-2" }))).rejects.toThrow(/could not be read/);
      expect(readFileSync(file)).toEqual(before);
    });

    it("leaves plaintext keys in config.json for the next launch to move", async () => {
      await seal({});
      const opened = vault(fakeEncryption({ readable: false }));
      await opened.open();
      writeConfig({ xai: { key: "xai-plain" }, composio: { apiKey: "ak_plain" } });
      await opened.migrateConfig(configPath);
      expect(readConfig()).toEqual({ xai: { key: "xai-plain" }, composio: { apiKey: "ak_plain" } });
      expect(logs.filter((line) => line.startsWith("credential migration failed")).length).toBe(2);
    });
  });

  describe("migrateConfig", () => {
    it("moves the Composio key into the vault and removes the old Connect fields", async () => {
      const opened = vault();
      await opened.open();
      writeConfig({ composio: { apiKey: " ak_live ", key: "old", url: "https://old" }, other: 1 });
      await opened.migrateConfig(configPath);
      expect(opened.read()).toEqual({ composioApiKey: "ak_live" });
      expect(onDisk()).toEqual({ composioApiKey: "ak_live" });
      expect(readConfig()).toEqual({ composio: { apiKey: "" }, other: 1 });
    });

    it("keeps a Composio key already in the vault over one left in config.json", async () => {
      await seal({ composioApiKey: "ak_saved" });
      const opened = vault();
      await opened.open();
      writeConfig({ composio: { apiKey: "ak_stale" } });
      await opened.migrateConfig(configPath);
      expect(opened.read()).toEqual({ composioApiKey: "ak_saved" });
      expect(readConfig()).toEqual({ composio: { apiKey: "" } });
    });

    it("moves workspace keys into the vault and deletes their plaintext", async () => {
      const opened = vault();
      await opened.open();
      writeConfig({ xai: { key: "xai-plain", model: "grok" }, box: { token: "box-plain" } });
      await opened.migrateConfig(configPath);
      expect(opened.read()).toEqual({ xaiApiKey: "xai-plain", boxToken: "box-plain" });
      expect(readConfig()).toEqual({ xai: { model: "grok" }, box: {} });
    });

    it("is quiet when the profile has no config.json yet", async () => {
      const opened = vault();
      await opened.open();
      await opened.migrateConfig(configPath);
      expect(logs).toEqual([]);
      expect(existsSync(configPath)).toBe(false);
    });

    // The old main.mjs ran these migrations again on a profile switch by
    // saving straight to disk, past the serialized state; the next key save
    // then derived from the stale state and wrote the migrated key away.
    it("keeps keys it migrated when another key is saved afterwards", async () => {
      await seal({ boxToken: "box-1" });
      const opened = vault();
      await opened.open();
      writeConfig({ xai: { key: "xai-from-switched-profile" } });
      await opened.migrateConfig(configPath);
      await opened.update((credentials) => ({ ...credentials, boxToken: "box-2" }));
      expect(onDisk()).toEqual({ boxToken: "box-2", xaiApiKey: "xai-from-switched-profile" });

      const relaunched = vault();
      await relaunched.open();
      expect(relaunched.read()).toEqual({ boxToken: "box-2", xaiApiKey: "xai-from-switched-profile" });
    });
  });
});
