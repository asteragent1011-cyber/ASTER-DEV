// The desktop app's saved keys: credentials.bin, encrypted by the operating
// system (safeStorage), and the single place the main process reads or
// changes them.
//
// One source of truth. Every read comes from the serialized state in
// secure-credential-state.mjs, and every write after open() goes through its
// queue, boot migrations included, so no copy can fall behind it and be
// written back over a newer key.
import fs from "node:fs";
import path from "node:path";
import { createSecureCredentialState } from "./secure-credential-state.mjs";
import { readSecureCredentials } from "./secure-credentials.mjs";
import { migrateWorkspaceCredentials } from "./workspace-credentials.mjs";

/**
 * @param {object} options
 * @param {string} options.file credentials.bin
 * @param {{ isAvailable(): Promise<boolean>, encrypt(text: string): Promise<Buffer>, decrypt(blob: Buffer): Promise<string> }} options.encryption
 * @param {() => Promise<void>} [options.beforeOpen] carries keys over from an
 *   older app identity before the file is read
 * @param {(line: string) => void} [options.log]
 */
export function createCredentialVault({
  file,
  encryption,
  beforeOpen = async () => {},
  log = () => {},
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  let state = null;
  // True when the store could not be READ this launch, which is not the same
  // as the user having saved nothing. The server's view of "configured" and
  // whether a fresh installation may be registered both key off this.
  let unavailable = false;

  async function persist(credentials) {
    // A failed read means we do not know what the existing encrypted document
    // contains. Never derive a replacement from that incomplete view.
    if (unavailable) throw new Error("The operating-system credential store could not be read this launch");
    if (!(await encryption.isAvailable())) throw new Error("The operating-system credential store is unavailable");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const encrypted = await encryption.encrypt(JSON.stringify(credentials));
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, encrypted, { mode: 0o600 });
    fs.renameSync(temporary, file);
  }

  async function update(derive, afterPersist) {
    if (!state) throw new Error("Secure credentials are not ready");
    return state.update(derive, afterPersist);
  }

  function rewriteConfig(configPath, config) {
    const temporary = `${configPath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(config, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, configPath);
  }

  // The Composio key moved from config.json to credentials.bin; its old
  // Connect credential and endpoint are no longer read at all.
  async function migrateComposio(configPath) {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    if (!config?.composio || typeof config.composio !== "object") return;
    let changed = false;
    const apiKey = config.composio.apiKey;
    if (typeof apiKey === "string" && apiKey.trim().startsWith("ak_")) {
      if (!state.read().composioApiKey) {
        // credentials.bin first: if it cannot take the key, the plaintext
        // stays and the next launch retries.
        await update((credentials) => ({ ...credentials, composioApiKey: credentials.composioApiKey || apiKey.trim() }));
      }
      config.composio.apiKey = "";
      changed = true;
    } else if (typeof apiKey === "string" && apiKey.trim()) {
      config.composio.apiKey = "";
      changed = true;
    }
    // Remove the unused secret rather than leave it in plaintext.
    for (const field of ["key", "url"]) {
      if (Object.hasOwn(config.composio, field)) {
        delete config.composio[field];
        changed = true;
      }
    }
    if (changed) rewriteConfig(configPath, config);
  }

  // The other workspace keys (xai, box, voice, OpenCode…): same treatment.
  // See workspace-credentials.mjs for the rules.
  async function migrateWorkspace(configPath) {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const planned = migrateWorkspaceCredentials(config, state.read());
    if (planned.credentialsChanged) {
      await update((credentials) => migrateWorkspaceCredentials(config, credentials).credentials);
    }
    if (planned.configChanged) rewriteConfig(configPath, planned.config);
  }

  return {
    /** Reads credentials.bin once per launch. Afterwards every change is
     * serialized; an unreadable store stays readable as {} but refuses writes. */
    async open() {
      await beforeOpen();
      const result = await readSecureCredentials({
        exists: () => fs.existsSync(file),
        isAvailable: () => encryption.isAvailable(),
        readFile: () => fs.readFileSync(file),
        decrypt: (buffer) => encryption.decrypt(buffer),
        sleep,
      });
      unavailable = result.status === "unavailable";
      if (unavailable) {
        // Deliberately loud: a silent {} once made a busy keychain look like
        // "your connected apps are gone".
        log(`credential store unreadable after retries (${result.error}); saved keys are not loaded this launch`);
      }
      state = createSecureCredentialState(result.credentials, persist, { writable: !unavailable });
      // The AssemblyAI key only fed the removed Teach a skill recorder; drop
      // the orphaned secret rather than keep it with no way to remove it.
      if (!unavailable && Object.hasOwn(result.credentials, "assemblyAiApiKey")) {
        try {
          await update(({ assemblyAiApiKey: _removed, ...rest }) => rest);
        } catch (error) {
          log(`orphaned AssemblyAI key not removed: ${error?.message ?? error}`);
        }
      }
    },

    get unavailable() {
      return unavailable;
    },

    /** A copy of the saved keys; {} before open(). */
    read() {
      return state ? state.read() : {};
    },

    /** Derive the next document from the latest one, persist it, then run
     * afterPersist (e.g. hand the key to the server); a failing afterPersist
     * restores the previous document. */
    update,

    /** Moves plaintext keys out of a profile's config.json into
     * credentials.bin. Safe to repeat: run at launch and on each profile
     * switch. Never throws; a failure leaves the plaintext for the next try. */
    async migrateConfig(configPath) {
      for (const migrate of [migrateComposio, migrateWorkspace]) {
        try {
          await migrate(configPath);
        } catch (error) {
          if (error?.code !== "ENOENT") log(`credential migration failed: ${error?.message ?? error}`);
        }
      }
    },
  };
}
