// Per-profile engine homes: every local profile uses this Mac's one login for
// each engine, and keeps its own engine transcripts.
//
// Engine CLIs keep session transcripts, prompt history and logs in their home
// folder (~/.claude/projects/*.jsonl, ~/.codex/sessions/, Kiro sessions). A
// profile's server points each CLI at a home inside its own data folder
// (DATA_DIR/engine-homes/<engine>), so a profile's conversations never sit in
// another profile's engine home. Only the sign-in is shared, automatically:
//
//   Claude  the Mac's own Claude Code login (Keychain "Claude Code-credentials")
//           is lent as CLAUDE_CODE_OAUTH_TOKEN (host-claude-login.ts); the
//           profile's config folder holds its transcripts. A token pasted in
//           Settings → Profiles (ASTER_SHARED_CLAUDE_OAUTH_TOKEN) still wins.
//   Codex   the profile's auth.json (and config.toml) are links to the Mac's
//           ~/.codex files. sessions/ and history stay in the profile.
//   Kiro    Kiro CLI keeps its sign-in outside KIRO_HOME (Application Support
//           on macOS), so a per-profile KIRO_HOME (drivers/acp/kiro.ts) is
//           already signed in with the Mac's login; only sessions move.
//   Antigravity  its sign-in file (acp_token.json) is one shared file under
//           ~/.aster/shared-auth, linked into each profile's Antigravity
//           profile (drivers/antigravity-acp.ts); its history stays there.
//
// A CLI that renews a login by replacing the file (instead of writing through
// the link) leaves a regular file behind; the next start keeps whichever copy
// is newer as the shared one and links again, so there is always one login.
//
// Applies only to a profile's server (PROFILE_ID). Dev rigs, tests and
// self-hosted servers keep the machine's engine homes exactly as before.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readlinkSync, renameSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { defaultDataDir } from "../electron/data-dir-migrate.mjs";
import { startHostClaudeLoginSharing } from "./host-claude-login.ts";

export const ENGINE_HOMES_DIR = "engine-homes";

export type SharedCredential = "linked" | "adopted" | "none";

export interface EngineHomes {
  claude: string;
  codex: string;
  /** What happened to the profile's Codex sign-in. */
  codexAuth: SharedCredential;
}

export function engineHome(dataDir: string, engine: "claude" | "codex" | "kiro"): string {
  return join(dataDir, ENGINE_HOMES_DIR, engine);
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    const stats = lstatSync(path);
    return stats.isFile() && !stats.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Make `profileFile` a link to the one `sharedFile` every profile uses.
 *   - a regular file in the profile (a sign-in made there, or a CLI that
 *     replaced the link while renewing) becomes the shared file when it is
 *     newer, or when there is no shared file yet;
 *   - a stale or dangling link is replaced or removed.
 * Returns "linked", "adopted" (the profile's file became the shared one) or
 * "none" (no sign-in anywhere yet).
 */
export function shareCredentialFile(profileFile: string, sharedFile: string, options: { adopt?: boolean } = {}): SharedCredential {
  if (resolve(profileFile) === resolve(sharedFile)) return "none";
  let adopted = false;
  // Settings (not a login) never flow back: a profile's own copy is kept.
  if (options.adopt === false && isFile(profileFile)) return "none";
  if (isFile(profileFile)) {
    const newer = !existsSync(sharedFile) || statSync(profileFile).mtimeMs > statSync(sharedFile).mtimeMs;
    if (newer) {
      mkdirSync(dirname(sharedFile), { recursive: true, mode: 0o700 });
      // copy-then-rename: the shared file is never half-written
      const temp = `${sharedFile}.aster-share.tmp`;
      copyFileSync(profileFile, temp);
      renameSync(temp, sharedFile);
      adopted = true;
    }
    unlinkSync(profileFile);
  } else if (isLink(profileFile)) {
    if (readlinkSync(profileFile) === sharedFile && existsSync(sharedFile)) return "linked";
    unlinkSync(profileFile);
  }
  if (!existsSync(sharedFile)) return "none";
  mkdirSync(dirname(profileFile), { recursive: true, mode: 0o700 });
  symlinkSync(sharedFile, profileFile, "file");
  return adopted ? "adopted" : "linked";
}

/** Where shared engine sign-ins live when the engine has no Mac-wide home
 * of its own: beside the profiles, never inside one. */
export function sharedAuthDir(home = homedir()): string {
  return join(defaultDataDir(home), "shared-auth");
}

/**
 * Create the profile's engine homes and point this process's environment at
 * them, so every CLI launch, auth probe and sign-in below inherits the same
 * folder. Returns null (and changes nothing) outside a profile.
 */
export function prepareEngineHomes(input: {
  dataDir: string;
  profileId: string | null;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Lend the Mac's Claude login (off in tests). */
  shareClaudeLogin?: boolean;
}): EngineHomes | null {
  if (!input.profileId) return null;
  const env = input.env ?? process.env;
  const home = input.home ?? homedir();
  const claude = engineHome(input.dataDir, "claude");
  const codex = engineHome(input.dataDir, "codex");
  for (const dir of [claude, codex, engineHome(input.dataDir, "kiro")]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  // The machine's own Codex home, before this process re-points CODEX_HOME.
  const inheritedCodexHome = env.ASTER_HOST_CODEX_HOME ?? env.CODEX_HOME;
  const hostCodexHome = inheritedCodexHome && isAbsolute(inheritedCodexHome)
    ? inheritedCodexHome
    : join(home, ".codex");
  env.ASTER_HOST_CODEX_HOME = hostCodexHome;
  env.CLAUDE_CONFIG_DIR = claude;
  env.CODEX_HOME = codex;
  let codexAuth: SharedCredential = "none";
  try {
    codexAuth = shareCredentialFile(join(codex, "auth.json"), join(hostCodexHome, "auth.json"));
    // Codex settings are the Mac's too; only link one that exists there.
    if (existsSync(join(hostCodexHome, "config.toml")) || isLink(join(codex, "config.toml"))) {
      shareCredentialFile(join(codex, "config.toml"), join(hostCodexHome, "config.toml"), { adopt: false });
    }
  } catch (error) {
    console.warn(`[profiles] could not share the Codex sign-in with this profile: ${(error as Error).message}`);
  }
  if (input.shareClaudeLogin ?? true) startHostClaudeLoginSharing();
  return { claude, codex, codexAuth };
}
