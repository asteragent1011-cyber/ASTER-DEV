import { describe, expect, it } from "vitest";

import { connectorRows, mcpRows, nextConnectorGrants, nextMcpSelection, type McpListingInput } from "./tools";

const listings: McpListingInput[] = [
  { name: "files", enabled: true, command: "/usr/local/bin/files-mcp", args: ["--token", "SECRET"], envKeys: ["API_KEY"] } as McpListingInput,
  { name: "docs", enabled: true, type: "http", url: "https://user:pw@docs.example.com/mcp?key=SECRET", auth: "needs-sign-in" },
  { name: "stream", enabled: false, type: "sse", url: "https://sse.example.com/" },
  { name: "banned", enabled: true, command: "npx", managedBy: "Acme" },
];

describe("ide tools: MCP rows", () => {
  it("shows a program name or host and never arguments, credentials or query strings", () => {
    const rows = mcpRows(listings, null);
    expect(rows.map((row) => [row.name, row.transport, row.where, row.status])).toEqual([
      ["files", "command", "files-mcp", "on"],
      ["docs", "http", "docs.example.com", "needs-sign-in"],
      ["stream", "sse", "sse.example.com", "off"],
      ["banned", "command", "npx", "blocked"],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/SECRET|API_KEY|pw@/);
  });

  it("mounts every enabled server without a list, else only the listed ones", () => {
    expect(mcpRows(listings, null).map((row) => row.mounted)).toEqual([true, true, false, false]);
    expect(mcpRows(listings, ["docs", "stream"]).map((row) => row.mounted)).toEqual([false, true, false, false]);
    expect(mcpRows(listings, []).map((row) => row.toggleable)).toEqual([true, true, false, false]);
  });

  it("writes the enabled set out on the first flip, then adds or removes one name", () => {
    expect(nextMcpSelection(listings, null, "files")).toEqual(["docs", "banned"]);
    expect(nextMcpSelection(listings, ["docs"], "files")).toEqual(["docs", "files"]);
    expect(nextMcpSelection(listings, ["docs", "files"], "docs")).toEqual(["files"]);
  });
});

describe("ide tools: connected apps", () => {
  it("describes each connected app's access with a tool count when known", () => {
    const rows = connectorRows(["slack", "gmail", "github"], { gmail: { tools: ["GMAIL_SEND_EMAIL"] }, slack: { tools: "*" } }, { slack: [{}, {}, {}] });
    expect(rows).toEqual([
      { slug: "github", level: "none", toolCount: null, on: false, editable: true },
      { slug: "gmail", level: "partial", toolCount: 1, on: true, editable: true },
      { slug: "slack", level: "all", toolCount: 3, on: true, editable: true },
    ]);
    expect(connectorRows(["gmail"], undefined, null)[0]).toMatchObject({ level: "all", on: true, toolCount: null });
  });

  it("marks a grants record this build cannot read as not editable", () => {
    const rows = connectorRows(["gmail"], { gmail: { tools: { prefix: "GMAIL_" } } }, null);
    expect(rows[0]).toMatchObject({ editable: false });
    expect(nextConnectorGrants({ gmail: { tools: { prefix: "GMAIL_" } } }, ["gmail"], "gmail", false)).toBeUndefined();
  });

  it("keeps every other app on when the first app is switched off", () => {
    expect(nextConnectorGrants(undefined, ["gmail", "slack", "github"], "slack", false)).toEqual({ gmail: { tools: "*" }, github: { tools: "*" } });
    expect(nextConnectorGrants(null, ["gmail"], "gmail", true)).toBeUndefined();
  });

  it("switches one app on with all tools, keeping an existing tool list, and off by removing it", () => {
    const grants = { gmail: { tools: ["GMAIL_SEND_EMAIL"] } };
    expect(nextConnectorGrants(grants, ["gmail", "slack"], "slack", true)).toEqual({ gmail: { tools: ["GMAIL_SEND_EMAIL"] }, slack: { tools: "*" } });
    expect(nextConnectorGrants(grants, ["gmail"], "gmail", true)).toEqual(grants);
    expect(nextConnectorGrants(grants, ["gmail"], "gmail", false)).toEqual({});
    expect(grants).toEqual({ gmail: { tools: ["GMAIL_SEND_EMAIL"] } });
  });
});
