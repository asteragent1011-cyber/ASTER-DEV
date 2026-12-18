// Local profiles: several people (or separate contexts) on one Mac, each with
// their own bots, chats, memories and workspaces.
//
// One profile is one data folder (~/.aster/profiles/<id>) served by its own
// harness process. Nothing in a profile's folder is shared with another
// profile; the only shared file is the registry, ~/.aster/profiles.json, which
// names the profiles and holds each one's passcode hash (never a passcode).
//
// A passcode is an in-app lock, not encryption: every profile folder belongs
// to the same macOS account, so anyone signed in to that account can read the
// files directly. Separate macOS accounts are the boundary for that.
//
// Plain ESM with injectable fs, like data-dir-migrate.mjs, so the desktop
// shell, the CLI and the TypeScript server resolve the same folder.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import * as nodeFs from "node:fs";
import { join, sep } from "node:path";

export const REGISTRY_NAME = "profiles.json";
export const PROFILES_DIR_NAME = "profiles";
export const DEFAULT_PROFILE_ID = "default";
const REGISTRY_VERSION = 1;
const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_PROFILES = 32;
const MAX_NAME = 60;
const MAX_AVATAR = 32;

/** Root entries that stay where they are when a flat folder becomes the
 * default profile: the registry itself, the profiles folder, and the
 * data-directory lease the desktop holds on the root while it migrates. */
function staysInRoot(name) {
  return name === REGISTRY_NAME ||
    name === "supabase.json" || // app-wide sign-in settings (supabase-auth.mjs)
    name === "shared-auth" || // engine sign-ins every profile shares (server/engine-homes.ts)
    name === `${REGISTRY_NAME}.tmp` ||
    name === PROFILES_DIR_NAME ||
    name === ".aster-server-child" ||
    name === ".openmausbot-server-child" ||
    /^(aster|openmausbot)-server\.lease(\..*)?$/.test(name) ||
    name === ".DS_Store";
}

/** JSON files whose absolute paths name the old flat folder (a bot's task
 * workspace, a room folder). Rewritten once, during the move. */
export const PATH_BEARING_FILES = ["bots.json", "groups.json", "config.json", "section-contexts.json", "room-handoffs.json"];

/** The sign-in email bound to a profile: trimmed, lowercased, one address.
 * Same rule as the account service (control-plane-client.mjs). "" if not. */
export function normalizeProfileEmail(value) {
  if (typeof value !== "string" || value.length > 254) return "";
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isAccountUserId(value) {
  return typeof value === "string" && UUID.test(value);
}

/** The profile bound to a Supabase Auth user, if any. */
export function findProfileByAccount(registry, userId) {
  return isAccountUserId(userId) ? registry.profiles.find((profile) => profile.supabaseUserId === userId) ?? null : null;
}

export function findProfileByEmail(registry, email) {
  const wanted = normalizeProfileEmail(email);
  return wanted ? registry.profiles.find((profile) => profile.email === wanted) ?? null : null;
}

export function isProfileId(id) {
  return typeof id === "string" && PROFILE_ID.test(id);
}

export function registryPath(root) {
  return join(root, REGISTRY_NAME);
}

export function profileDir(root, id) {
  if (!isProfileId(id)) throw new Error("Invalid profile id");
  return join(root, PROFILES_DIR_NAME, id);
}

function validRegistry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (!Array.isArray(value.profiles) || value.profiles.length === 0 || value.profiles.length > MAX_PROFILES) return false;
  const ids = new Set();
  const emails = new Set();
  const accounts = new Set();
  for (const profile of value.profiles) {
    if (!profile || typeof profile !== "object" || !isProfileId(profile.id) || ids.has(profile.id)) return false;
    if (typeof profile.name !== "string" || !profile.name.trim()) return false;
    if (profile.passcodeHash !== undefined && typeof profile.passcodeHash !== "string") return false;
    if (profile.email !== undefined) {
      // one profile per sign-in email, stored normalized
      if (normalizeProfileEmail(profile.email) !== profile.email || emails.has(profile.email)) return false;
      emails.add(profile.email);
    }
    if (profile.supabaseUserId !== undefined) {
      if (!isAccountUserId(profile.supabaseUserId) || accounts.has(profile.supabaseUserId)) return false;
      accounts.add(profile.supabaseUserId);
    }
    ids.add(profile.id);
  }
  return ids.has(value.activeProfileId);
}

/** The registry, or null when there is none yet. A registry that exists but
 * cannot be read throws: guessing would hand one person's data to another. */
export function readRegistry(root, fs = nodeFs) {
  let text;
  try {
    text = fs.readFileSync(registryPath(root), "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const value = JSON.parse(text);
  if (!validRegistry(value)) throw new Error(`${registryPath(root)} is not a valid profile registry`);
  return value;
}

export function writeRegistry(root, registry, fs = nodeFs) {
  if (!validRegistry(registry)) throw new Error("Refusing to write an invalid profile registry");
  const target = registryPath(root);
  const temp = `${target}.tmp`;
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  fs.writeFileSync(temp, `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temp, target);
}

/** The data folder of the active profile under `root`, or null when `root`
 * has no registry (a flat, pre-profiles folder, or a fresh machine). Never
 * throws: a broken registry also returns null, and the desktop, which reads
 * the registry strictly, refuses to start rather than picking a folder. */
export function activeProfileDataDir(root, fs = nodeFs) {
  try {
    const registry = readRegistry(root, fs);
    return registry ? { id: registry.activeProfileId, dir: profileDir(root, registry.activeProfileId), migratedRoot: registry.legacyRootProfileId === registry.activeProfileId } : null;
  } catch {
    return null;
  }
}

function rewritePathPrefixes(value, prefixes, replacement, keep) {
  if (typeof value === "string") {
    if (keep.some((prefix) => value === prefix || value.startsWith(prefix + sep))) return value;
    for (const prefix of prefixes) {
      if (value === prefix) return replacement;
      if (value.startsWith(prefix + sep)) return replacement + value.slice(prefix.length);
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => rewritePathPrefixes(item, prefixes, replacement, keep));
  if (value && typeof value === "object") {
    const next = {};
    for (const [key, item] of Object.entries(value)) next[key] = rewritePathPrefixes(item, prefixes, replacement, keep);
    return next;
  }
  return value;
}

/** Rewrite every absolute path in a JSON file that starts with one of
 * `prefixes` to start with `replacement` instead. False when the file is
 * missing, unreadable or unchanged. */
export function rewriteJsonPaths(file, prefixes, replacement, fs = nodeFs) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return false;
  }
  const next = rewritePathPrefixes(parsed, prefixes, replacement, []);
  const serialized = JSON.stringify(next, null, 2);
  if (serialized === JSON.stringify(parsed, null, 2)) return false;
  const temp = `${file}.path-rewrite.tmp`;
  fs.writeFileSync(temp, `${serialized}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  return true;
}

/** Re-point absolute paths written under the old flat folder (or a legacy
 * link to it) at the same entry inside the default profile. Only strings
 * that start with one of those folders change; already-moved paths and
 * anything else are left exactly as they were. */
export function rewriteProfilePaths(file, { root, aliases = [], target }, fs = nodeFs) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return false;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  const next = rewritePathPrefixes(parsed, [root, ...aliases], target, [join(root, PROFILES_DIR_NAME)]);
  const serialized = JSON.stringify(next, null, 2);
  if (serialized === JSON.stringify(parsed, null, 2)) return false;
  const temp = `${file}.profile-move.tmp`;
  fs.writeFileSync(temp, `${serialized}\n`, { mode: 0o600 });
  fs.renameSync(temp, file);
  return true;
}

/**
 * First run with profiles: make the registry, and move a flat folder's data
 * into profiles/default so every existing bot and chat stays where its owner
 * left it. Runs only while the caller holds the root's data-directory lease
 * (no harness can have a file open), and is safe to repeat after a crash: the
 * registry is written last, so a half-finished move resumes on the next run.
 *
 * Returns "none" (registry already there), "created" (fresh machine) or
 * "migrated" (a flat folder became the default profile).
 */
export function ensureProfiles(root, options = {}) {
  const fs = options.fs ?? nodeFs;
  const now = options.now ?? (() => new Date().toISOString());
  if (readRegistry(root, fs)) return "none";
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const target = profileDir(root, DEFAULT_PROFILE_ID);
  const entries = fs.readdirSync(root).filter((name) => !staysInRoot(name));
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  for (const name of entries) {
    const destination = join(target, name);
    if (fs.existsSync(destination)) {
      throw new Error(`Cannot move ${join(root, name)} into the default profile: ${destination} already exists`);
    }
    fs.renameSync(join(root, name), destination);
  }
  const moved = entries.length > 0 || fs.readdirSync(target).length > 0;
  if (moved) {
    for (const file of PATH_BEARING_FILES) {
      rewriteProfilePaths(join(target, file), { root, aliases: options.aliases ?? [], target }, fs);
    }
  }
  writeRegistry(root, {
    version: REGISTRY_VERSION,
    activeProfileId: DEFAULT_PROFILE_ID,
    ...(moved ? { legacyRootProfileId: DEFAULT_PROFILE_ID } : {}),
    profiles: [{ id: DEFAULT_PROFILE_ID, name: options.defaultName ?? "Me", createdAt: now() }],
  }, fs);
  return moved ? "migrated" : "created";
}

// scrypt with a per-profile salt. N=2^15 costs ~100ms here: cheap for one
// unlock, slow for a guessing loop (which the limiter below slows further).
const SCRYPT = { N: 32_768, r: 8, p: 1, keyLength: 32 };

/** A profile PIN: 4 to 6 digits. Short on purpose (it guards the app, not
 * the files); the scrypt cost and the unlock back-off carry the weight. */
export const PIN_PATTERN = /^\d{4,6}$/;

export function hashPasscode(passcode) {
  if (typeof passcode !== "string" || !PIN_PATTERN.test(passcode)) {
    throw new Error("A PIN must be 4 to 6 digits");
  }
  const salt = randomBytes(16);
  const hash = scryptSync(passcode.normalize("NFKC"), salt, SCRYPT.keyLength, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024,
  });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export function verifyPasscode(passcode, stored) {
  if (typeof passcode !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isSafeInteger) || N > 1 << 20 || r > 32 || p > 16) return false;
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  if (salt.length < 16 || expected.length !== SCRYPT.keyLength) return false;
  let actual;
  try {
    actual = scryptSync(passcode.normalize("NFKC"), salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 });
  } catch {
    return false;
  }
  return timingSafeEqual(actual, expected);
}

/** Wrong passcodes back off: free for the first few, then a growing wait
 * (capped at five minutes) before that profile accepts another try. */
export function createUnlockLimiter({ now = () => Date.now(), freeAttempts = 4 } = {}) {
  const failures = new Map();
  return {
    retryAfterMs(id) {
      const entry = failures.get(id);
      return entry ? Math.max(0, entry.until - now()) : 0;
    },
    failed(id) {
      const count = (failures.get(id)?.count ?? 0) + 1;
      const wait = count <= freeAttempts ? 0 : Math.min(300_000, 1_000 * 2 ** (count - freeAttempts));
      failures.set(id, { count, until: now() + wait });
    },
    succeeded(id) {
      failures.delete(id);
    },
  };
}

function cleanName(name) {
  if (typeof name !== "string") throw new Error("A profile needs a name");
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (!trimmed || trimmed.length > MAX_NAME || /[\p{Cc}\p{Cf}]/u.test(trimmed)) {
    throw new Error(`A profile name must be 1 to ${MAX_NAME} visible characters`);
  }
  return trimmed;
}

function cleanAvatar(avatar) {
  if (avatar === undefined || avatar === null || avatar === "") return undefined;
  if (typeof avatar !== "string" || avatar.length > MAX_AVATAR || !/^[\w-]+$/.test(avatar)) {
    throw new Error("Unsupported profile avatar");
  }
  return avatar;
}

/** What the renderer may see: never a passcode hash. */
export function publicProfiles(registry) {
  return registry.profiles.map(({ id, name, avatar, email, supabaseUserId, passcodeHash, createdAt }) => ({
    id, name, ...(avatar ? { avatar } : {}), ...(email ? { email } : {}), synced: Boolean(supabaseUserId),
    locked: Boolean(passcodeHash), createdAt,
    active: id === registry.activeProfileId,
  }));
}

/** Ask who is using the app at launch when there is a choice to make, or
 * when the profile that would open is locked. */
export function needsLaunchPicker(registry) {
  const active = registry.profiles.find((profile) => profile.id === registry.activeProfileId);
  return registry.profiles.length > 1 || Boolean(active?.passcodeHash);
}

export function findProfile(registry, id) {
  return registry.profiles.find((profile) => profile.id === id) ?? null;
}

export function createProfile(root, input, options = {}) {
  const fs = options.fs ?? nodeFs;
  const registry = readRegistry(root, fs);
  if (!registry) throw new Error("Profiles are not set up yet");
  if (registry.profiles.length >= MAX_PROFILES) throw new Error(`At most ${MAX_PROFILES} profiles`);
  const name = cleanName(input?.name);
  const avatar = cleanAvatar(input?.avatar);
  const passcodeHash = input?.passcode ? hashPasscode(input.passcode) : undefined;
  const email = input?.email === undefined ? "" : normalizeProfileEmail(input.email);
  const supabaseUserId = input?.supabaseUserId;
  if (supabaseUserId !== undefined && !isAccountUserId(supabaseUserId)) throw new Error("Invalid account id");
  if (supabaseUserId && findProfileByAccount(registry, supabaseUserId)) throw new Error("Another profile on this Mac already uses that account");
  if (input?.email !== undefined && !email) throw new Error("Enter a valid email address");
  if (email && findProfileByEmail(registry, email)) throw new Error("Another profile on this Mac already uses that email");
  let id;
  do id = `p-${randomBytes(5).toString("hex")}`; while (findProfile(registry, id));
  fs.mkdirSync(profileDir(root, id), { recursive: true, mode: 0o700 });
  const profile = {
    id, name, ...(avatar ? { avatar } : {}), ...(email ? { email } : {}), ...(supabaseUserId ? { supabaseUserId } : {}),
    ...(passcodeHash ? { passcodeHash } : {}),
    createdAt: (options.now ?? (() => new Date().toISOString()))(),
  };
  writeRegistry(root, { ...registry, profiles: [...registry.profiles, profile] }, fs);
  return profile;
}

/** Rename, re-avatar, or set/clear a passcode. A locked profile's current
 * passcode is checked by the caller (it owns the limiter). */
export function updateProfile(root, id, changes, options = {}) {
  const fs = options.fs ?? nodeFs;
  const registry = readRegistry(root, fs);
  if (!registry || !findProfile(registry, id)) throw new Error("No such profile");
  const profiles = registry.profiles.map((profile) => {
    if (profile.id !== id) return profile;
    const next = { ...profile };
    if (changes.name !== undefined) next.name = cleanName(changes.name);
    if (changes.avatar !== undefined) {
      const avatar = cleanAvatar(changes.avatar);
      if (avatar) next.avatar = avatar;
      else delete next.avatar;
    }
    if (changes.passcode !== undefined) {
      if (changes.passcode) next.passcodeHash = hashPasscode(changes.passcode);
      else delete next.passcodeHash;
    }
    if (changes.email !== undefined) {
      // Callers bind an email only after its owner proved it (an emailed code).
      const email = normalizeProfileEmail(changes.email);
      if (!email) throw new Error("Enter a valid email address");
      const owner = findProfileByEmail(registry, email);
      if (owner && owner.id !== id) throw new Error("Another profile on this Mac already uses that email");
      next.email = email;
    }
    if (changes.supabaseUserId !== undefined) {
      if (!isAccountUserId(changes.supabaseUserId)) throw new Error("Invalid account id");
      const owner = findProfileByAccount(registry, changes.supabaseUserId);
      if (owner && owner.id !== id) throw new Error("Another profile on this Mac already uses that account");
      next.supabaseUserId = changes.supabaseUserId;
    }
    return next;
  });
  writeRegistry(root, { ...registry, profiles }, fs);
  return findProfile({ profiles }, id);
}

export function setActiveProfile(root, id, options = {}) {
  const fs = options.fs ?? nodeFs;
  const registry = readRegistry(root, fs);
  if (!registry || !findProfile(registry, id)) throw new Error("No such profile");
  if (registry.activeProfileId !== id) writeRegistry(root, { ...registry, activeProfileId: id }, fs);
}

/** Remove a profile from the registry and return its folder; the caller moves
 * that folder to the Trash (recoverable) rather than deleting it here. The
 * open profile and the last profile cannot be removed. */
export function removeProfile(root, id, options = {}) {
  const fs = options.fs ?? nodeFs;
  const registry = readRegistry(root, fs);
  if (!registry || !findProfile(registry, id)) throw new Error("No such profile");
  if (registry.activeProfileId === id) throw new Error("Switch to another profile before removing this one");
  if (registry.profiles.length === 1) throw new Error("The last profile cannot be removed");
  const { legacyRootProfileId, ...rest } = registry;
  writeRegistry(root, {
    ...rest,
    ...(legacyRootProfileId && legacyRootProfileId !== id ? { legacyRootProfileId } : {}),
    profiles: registry.profiles.filter((profile) => profile.id !== id),
  }, fs);
  return profileDir(root, id);
}
