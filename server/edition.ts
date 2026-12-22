// Which edition this server runs. ASTER is the open-source edition: there is no
// licensed layer, and nothing is ever loaded from disk to change that.
//
// A server configured for hosted sign-in (ASTER_ADMIN_*) still counts as hosted,
// so every remote sign-in path keeps refusing instead of falling back to
// pairing codes or email.

export interface EditionStatus {
  edition: "oss";
  /** Core features switched on for this server (sorted). */
  features: string[];
  /** Something hinted at another edition; says why it is not running. */
  notice?: string;
}

/** Core features that stay off. Only the verification fixture switches them
 * on, through ASTER_TEST_FEATURES, so their tests drive a real server. "admin"
 * is not here: no setting may open hosted access. */
const OPTIONAL_FEATURES = ["billing", "budgets", "whitelabel"];

export function editionStatus(env: NodeJS.ProcessEnv = process.env): EditionStatus {
  const requested = env.ASTER_TEST_FEATURES?.split(",") ?? [];
  return {
    edition: "oss",
    features: OPTIONAL_FEATURES.filter((feature) => requested.includes(feature)),
    ...(env.ASTER_LICENSE_KEY ? { notice: "ASTER_LICENSE_KEY is set but no enterprise layer exists in ASTER; the key is ignored" } : {}),
  };
}

/** Feature gates in core ask this and nothing else. */
export function entitled(feature: string): boolean {
  return editionStatus().features.includes(feature);
}

/** The edition as a non-admin session sees it: without the operator notice. */
export function editionForMembers(status: EditionStatus): EditionStatus {
  return { edition: status.edition, features: status.features };
}

/** One line for the startup log. */
export function describeEdition(status: EditionStatus): string {
  return `openmausbot open-source edition${status.notice ? ` (${status.notice})` : ""}`;
}

export function hostedWorkspaceConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ASTER_ADMIN_URL !== undefined || env.ASTER_ADMIN_WORKSPACE !== undefined || env.ASTER_ADMIN_MEMBERSHIP !== undefined;
}

/** Validate the operator's complete hosted configuration before any session
 * can delegate membership authority. A partial setting is never standalone. */
export function hostedWorkspaceConfiguration(env: NodeJS.ProcessEnv = process.env): { admin: URL; tenant: URL; workspace: string; portalMembership: boolean } | null {
  try {
    const origin = (raw: string | undefined) => {
      if (!raw || raw !== raw.trim()) throw new Error("missing origin");
      const url = new URL(raw);
      if (url.protocol !== "https:" || (raw !== url.origin && raw !== `${url.origin}/`)) throw new Error("invalid origin");
      return url;
    };
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(env.ASTER_ADMIN_WORKSPACE ?? "")) return null;
    if (env.ASTER_ADMIN_MEMBERSHIP !== undefined && !["local", "portal"].includes(env.ASTER_ADMIN_MEMBERSHIP)) return null;
    return { admin: origin(env.ASTER_ADMIN_URL), tenant: origin(env.ASTER_PUBLIC_URL), workspace: env.ASTER_ADMIN_WORKSPACE!, portalMembership: env.ASTER_ADMIN_MEMBERSHIP === "portal" };
  } catch { return null; }
}

/** Who decides who may use this workspace, for Settings → People and
 * Remote access. On a portal-membership workspace the organisation's Admin
 * does, and `peopleUrl` opens its People page for this workspace (identifiers
 * only; Admin authorizes its own visitor). A hosted workspace never issues
 * pairing codes or email sign-in: people come in through the portal. */
export function workspaceMembership(env: NodeJS.ProcessEnv = process.env):
  { authority: "local" | "portal"; pairingCodes: boolean; peopleUrl?: string } {
  const hosted = hostedWorkspaceConfiguration(env);
  const pairingCodes = !hostedWorkspaceConfigured(env);
  if (!hosted?.portalMembership) return { authority: "local", pairingCodes };
  const people = new URL("/people", hosted.admin);
  people.search = new URLSearchParams({ workspace: hosted.workspace }).toString();
  return { authority: "portal", pairingCodes, peopleUrl: people.href };
}
