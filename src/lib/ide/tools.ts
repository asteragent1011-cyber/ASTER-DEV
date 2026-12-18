// The IDE's Tools panel: which MCP servers and connected apps the assistant
// can reach. Pure helpers over the listings Plugins already reads; every
// write is the same per-bot PATCH the bot's Access settings make.
import type { ConnectorToolGrant } from "../../../shared/wire";
import { connectorServiceAccess, isConnectorToolsRecordShape, type ConnectorAccessLevel } from "@/lib/connector-grants";
import { mcpServersForBot } from "@/lib/mcp-servers";

/** One entry of GET /api/mcp/servers. Only the fields the panel shows are
 * named: arguments, env names and header names never reach a row. */
export interface McpListingInput {
  name: string;
  enabled: boolean;
  command?: string;
  type?: "http" | "sse";
  url?: string;
  auth?: "signed-in" | "needs-sign-in";
  managedBy?: string;
}

export type McpRowStatus = "on" | "off" | "needs-sign-in" | "blocked";

export interface McpRow {
  name: string;
  transport: "command" | "http" | "sse";
  /** the program's file name or the server's host: never arguments, a
   * query string or a path that could carry a token */
  where: string;
  status: McpRowStatus;
  /** whether this bot's turns mount it */
  mounted: boolean;
  /** a switch can change `mounted` */
  toggleable: boolean;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function programName(command: string): string {
  return command.trim().split(/[\\/]/).pop() ?? "";
}

export function mcpRows(listings: readonly McpListingInput[], own: readonly string[] | null | undefined): McpRow[] {
  const mounted = new Set(mcpServersForBot([...listings], own ? [...own] : own).map((server) => server.name));
  return listings.map((server) => {
    const url = server.url;
    const remote = typeof url === "string";
    const status: McpRowStatus = server.managedBy ? "blocked"
      : !server.enabled ? "off"
        : server.auth === "needs-sign-in" ? "needs-sign-in"
          : "on";
    return {
      name: server.name,
      transport: remote ? (server.type === "sse" ? "sse" : "http") : "command",
      where: remote ? hostOf(url) : programName(server.command ?? ""),
      status,
      mounted: status !== "blocked" && mounted.has(server.name),
      toggleable: server.enabled && !server.managedBy,
    };
  });
}

/** The bot's next `mcpServers` list after flipping one server. An absent
 * list means "every enabled server", so the first flip writes that set out
 * explicitly, as the Access settings do. */
export function nextMcpSelection(listings: readonly McpListingInput[], own: readonly string[] | null | undefined, name: string): string[] {
  const current = own == null ? listings.filter((server) => server.enabled).map((server) => server.name) : [...own];
  return current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
}

export interface ConnectorRow {
  slug: string;
  level: ConnectorAccessLevel;
  /** granted tools when partial; else the service's listed tools, if known */
  toolCount: number | null;
  on: boolean;
  /** false when the bot's grants hold a shape this build cannot rewrite */
  editable: boolean;
}

export function connectorRows(
  connected: readonly string[],
  grants: unknown,
  listed: Readonly<Record<string, readonly unknown[]>> | null,
): ConnectorRow[] {
  return [...connected].sort().map((slug) => {
    const access = connectorServiceAccess(grants, slug);
    const listedCount = listed?.[slug]?.length ?? null;
    return {
      slug,
      level: access.level,
      toolCount: access.level === "partial" && access.editable ? access.count : listedCount,
      on: access.level !== "none",
      editable: access.editable,
    };
  });
}

/** The bot's next `connectorTools` record after switching one app on or
 * off, or undefined when the record cannot be rewritten safely. Switching
 * on keeps an existing tool list, else grants every tool. Without a record
 * every app is reachable, so switching one off writes the others out as
 * all-tools grants: apps connected later then stay off for this bot. */
export function nextConnectorGrants(
  grants: unknown,
  connected: readonly string[],
  slug: string,
  on: boolean,
): Record<string, ConnectorToolGrant> | undefined {
  if (grants === undefined || grants === null) {
    if (on) return undefined;
    return Object.fromEntries(connected.filter((other) => other !== slug).map((other) => [other, { tools: "*" as const }]));
  }
  if (!isConnectorToolsRecordShape(grants)) return undefined;
  const next: Record<string, ConnectorToolGrant> = { ...grants };
  if (!on) delete next[slug];
  else if (!next[slug]) next[slug] = { tools: "*" };
  return next;
}
