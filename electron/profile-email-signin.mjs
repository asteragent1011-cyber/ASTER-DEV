// Sign in to a local profile with an email address (Gmail or any other).
//
// An 8-digit code is emailed by an ASTER account service (the control plane
// API in cloudflare/control-plane, reached through control-plane-client.mjs)
// and checked by it. Proving the address then picks the profile:
//   - a profile already bound to that email opens (this is also how someone
//     who forgot their PIN gets back in);
//   - otherwise a new, empty profile is created and bound to it.
//
// Off unless ASTER_ACCOUNTS_URL names an ASTER-owned service: the
// control-plane client's packaged default is upstream ASTER's account
// server, and a person's address must not go there by accident.
//
// The email only chooses which ~/.aster/profiles/<id> folder is opened. It
// never reaches that profile's server or its engine CLIs (their shared
// sign-ins live elsewhere: server/engine-homes.ts), and the account service's
// own session token is dropped as soon as the code is checked.
import { randomUUID } from "node:crypto";

import { createControlPlaneClient, ControlPlaneError, normalizeControlPlaneURL } from "./control-plane-client.mjs";
import { createSupabaseAuth, SupabaseAuthError } from "./supabase-auth.mjs";
import {
  createProfile,
  findProfile,
  findProfileByAccount,
  findProfileByEmail,
  normalizeProfileEmail,
  readRegistry,
  updateProfile,
} from "./profiles.mjs";

export const ACCOUNTS_URL_ENV = "ASTER_ACCOUNTS_URL";
/** How long a proven email may open its profile without the PIN. */
const GRANT_TTL_MS = 5 * 60_000;

export { supabaseConfig } from "./supabase-auth.mjs";

export function profileSignInURL(environment = process.env) {
  return normalizeControlPlaneURL(environment[ACCOUNTS_URL_ENV] ?? "");
}

const MESSAGES = {
  invalid_email: "Enter a valid email address",
  invalid_otp: "Enter the 8-digit code from the email",
  rate_limited: "Too many tries. Wait a minute, then ask for a new code.",
  control_plane_unavailable: "The sign-in service cannot be reached. Check your connection, or unlock with your PIN.",
};

/** One sentence for the person; never the service's raw response. */
export function signInErrorMessage(error) {
  if (error instanceof ControlPlaneError) {
    // status 0: the client refused it locally (bad address or code shape)
    if (!error.status && MESSAGES[error.code]) return MESSAGES[error.code];
    if (error.status === 400 || error.status === 401 || error.status === 403) return "That code is not right, or it expired. Ask for a new one.";
    if (error.status === 429) return MESSAGES.rate_limited;
    return MESSAGES.control_plane_unavailable;
  }
  return error?.message || MESSAGES.control_plane_unavailable;
}

function nameFromEmail(email) {
  const local = email.split("@", 1)[0].replace(/[._+-]+/g, " ").trim();
  const name = local ? local.replace(/\b\w/g, (letter) => letter.toUpperCase()) : email;
  return name.slice(0, 60);
}

/**
 * Supabase Auth (ASTER_SUPABASE_URL + ASTER_SUPABASE_ANON_KEY) is preferred;
 * the emailed-code account service (ASTER_ACCOUNTS_URL) is the fallback.
 *
 * @param {{ root: string, baseURL?: string, client?: ReturnType<typeof createControlPlaneClient>,
 *   supabase?: { url: string, anonKey: string } | null, supabaseAuth?: ReturnType<typeof createSupabaseAuth>,
 *   fetchImpl?: typeof fetch, now?: () => number }} options
 */
export function createProfileEmailSignIn({ root, baseURL, client, supabase, supabaseAuth, fetchImpl, now = Date.now }) {
  const accounts = supabaseAuth ?? (supabase ? createSupabaseAuth({ ...supabase, fetchImpl, now }) : null);
  const service = accounts ? null : client ?? (baseURL ? createControlPlaneClient({ baseURL, fetchImpl }) : null);
  // ticket -> { session: Promise, cancel, linkTo }
  const pendingLinks = new Map();
  // profile id -> expiry of the unlock a proven email earned
  const grants = new Map();

  async function prove(rawEmail, code) {
    if (!service) throw new Error("Email sign-in is not set up on this Mac");
    const email = normalizeProfileEmail(rawEmail);
    if (!email) throw new Error(MESSAGES.invalid_email);
    try {
      const { user } = await service.verifyOTP(email, code);
      if (normalizeProfileEmail(user?.email) !== email) throw new ControlPlaneError("invalid_response");
    } catch (error) {
      throw new Error(signInErrorMessage(error));
    }
    return email;
  }

  /** Open (or create, or link) the profile of a Supabase user whose address
   * is confirmed. A profile already bound to another account is never
   * taken over by email alone. */
  function bindAccount(session, linkTo) {
    if (!session.emailConfirmed || !normalizeProfileEmail(session.email)) {
      throw new Error("Confirm your email first: open the link Supabase sent you.");
    }
    const email = normalizeProfileEmail(session.email);
    const registry = readRegistry(root);
    if (!registry) throw new Error("Profiles are not set up yet");
    let profile = findProfileByAccount(registry, session.userId);
    if (!profile) {
      const byEmail = findProfileByEmail(registry, email);
      if (byEmail?.supabaseUserId && byEmail.supabaseUserId !== session.userId) {
        throw new Error("That email belongs to a profile linked to a different account");
      }
      profile = byEmail;
    }
    if (linkTo) {
      if (profile && profile.id !== linkTo) throw new Error("That account already opens another profile on this Mac");
      if (!findProfile(registry, linkTo)) throw new Error("No such profile");
      profile = updateProfile(root, linkTo, { email, supabaseUserId: session.userId });
    } else if (!profile) {
      profile = createProfile(root, { name: nameFromEmail(email), email, supabaseUserId: session.userId });
      grants.set(profile.id, now() + GRANT_TTL_MS);
      return { profileId: profile.id, name: profile.name, email, created: true, locked: false, session };
    } else {
      profile = updateProfile(root, profile.id, { email, supabaseUserId: session.userId });
    }
    grants.set(profile.id, now() + GRANT_TTL_MS);
    return { profileId: profile.id, name: profile.name, email, created: false, locked: Boolean(profile.passcodeHash), session };
  }

  function accountError(error) {
    return new Error(error instanceof SupabaseAuthError ? error.message : error?.message || "Sign-in failed");
  }

  return {
    enabled: () => service !== null || accounts !== null,
    /** "supabase" (password or link), "code" (emailed 8-digit code), or null. */
    mode: () => (accounts ? "supabase" : service ? "code" : null),

    /**
     * Supabase: sign in with a password, create an account, or email a link.
     * Returns the signed-in result, or a ticket to wait on while the person
     * opens the emailed link (sign-up confirmation or magic link).
     * @param {{ method: "password" | "signup" | "link", email: string, password?: string, linkTo?: string }} input
     */
    async startAccount(input) {
      if (!accounts) throw new Error("Supabase sign-in is not set up on this Mac");
      const email = normalizeProfileEmail(input?.email);
      if (!email) throw new Error(MESSAGES.invalid_email);
      const password = typeof input?.password === "string" ? input.password : "";
      const linkTo = typeof input?.linkTo === "string" ? input.linkTo : undefined;
      try {
        if (input?.method === "password") {
          if (!password) throw new Error("Enter your password");
          return { status: "signed-in", result: bindAccount(await accounts.signInWithPassword(email, password), linkTo) };
        }
        const flow = input?.method === "signup"
          ? await (password.length >= 6 ? accounts.signUp(email, password) : Promise.reject(new Error("Choose a longer password (at least 6 characters).")))
          : await accounts.sendMagicLink(email);
        if (flow.immediate) return { status: "signed-in", result: bindAccount(await flow.session, linkTo) };
        const ticket = randomUUID();
        flow.session.catch(() => {});
        pendingLinks.set(ticket, { ...flow, linkTo });
        return { status: "check-email", ticket, email };
      } catch (error) {
        throw accountError(error);
      }
    },

    /** Resolves once the emailed link is opened on this Mac. */
    async waitAccount(ticket) {
      const flow = pendingLinks.get(ticket);
      if (!flow) throw new Error("This sign-in is no longer pending. Start again.");
      try {
        return bindAccount(await flow.session, flow.linkTo);
      } catch (error) {
        throw accountError(error);
      } finally {
        pendingLinks.delete(ticket);
      }
    },

    cancelAccount(ticket) {
      pendingLinks.get(ticket)?.cancel?.();
      pendingLinks.delete(ticket);
    },

    /** Fresh tokens for a stored session (main keeps them encrypted). */
    async refreshAccount(refreshToken) {
      if (!accounts) throw new Error("Supabase sign-in is not set up on this Mac");
      return accounts.refresh(refreshToken);
    },

    async start(rawEmail) {
      if (!service) throw new Error("Email sign-in is not set up on this Mac");
      const email = normalizeProfileEmail(rawEmail);
      if (!email) throw new Error(MESSAGES.invalid_email);
      try {
        await service.requestOTP(email);
      } catch (error) {
        throw new Error(signInErrorMessage(error));
      }
      return { email };
    },

    /** Check the code, then open (or make) that email's profile. Nothing is
     * looked up or created before the address is proven. */
    async findOrCreate(rawEmail, code) {
      const email = await prove(rawEmail, code);
      const registry = readRegistry(root);
      if (!registry) throw new Error("Profiles are not set up yet");
      let profile = findProfileByEmail(registry, email);
      const created = !profile;
      if (!profile) profile = createProfile(root, { name: nameFromEmail(email), email });
      grants.set(profile.id, now() + GRANT_TTL_MS);
      return { profileId: profile.id, name: profile.name, email, created, locked: Boolean(profile.passcodeHash) };
    },

    /** Bind a proven email to an existing profile (the open one). */
    async link(profileId, rawEmail, code) {
      const registry = readRegistry(root);
      if (!registry || !findProfile(registry, profileId)) throw new Error("No such profile");
      const email = await prove(rawEmail, code);
      updateProfile(root, profileId, { email });
      return { profileId, email };
    },

    /** Whether a proven email may still set this profile's first PIN. */
    hasGrant(profileId) {
      const expiry = grants.get(profileId);
      if (expiry !== undefined && expiry <= now()) grants.delete(profileId);
      return (grants.get(profileId) ?? 0) > now();
    },

    /** Spend the grant: opening the profile once, in place of its PIN. */
    consumeGrant(profileId) {
      const valid = this.hasGrant(profileId);
      grants.delete(profileId);
      return valid;
    },
  };
}
