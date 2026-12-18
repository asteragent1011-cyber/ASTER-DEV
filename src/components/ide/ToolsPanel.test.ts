import { createElement } from "react";
import type * as ReactModule from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot } from "@/state/store";
import { ToolsPanel } from "./ToolsPanel";

// useState slots in render order: picked, MCP list, MCP counts, apps data,
// confirm-off. Effects do not run in a static render, so tests set the
// loaded state directly.
const fixture = vi.hoisted(() => ({
  values: [] as unknown[],
  index: 0,
  configured: true,
  dispatch: vi.fn(),
  switches: [] as Array<Record<string, unknown>>,
  confirm: null as Record<string, unknown> | null,
}));
vi.mock("react", async (original) => ({
  ...await original<typeof ReactModule>(),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = initial;
    return [fixture.values[index], (next: unknown) => {
      fixture.values[index] = typeof next === "function" ? (next as (value: unknown) => unknown)(fixture.values[index]) : next;
    }];
  },
}));
vi.mock("@/state/store", () => ({
  api: vi.fn(() => new Promise(() => {})),
  useStore: () => ({ state: { config: { composio: { configured: fixture.configured } } }, dispatch: fixture.dispatch }),
}));
vi.mock("@/components/PluginsPanel", () => ({ preloadConnectedApps: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/components/Avatar", () => ({ BotAvatar: () => null }));
vi.mock("@/components/SettingsPrimitives", async () => {
  const { createElement: h } = await vi.importActual<typeof ReactModule>("react");
  return { Switch: (props: Record<string, unknown>) => { fixture.switches.push(props); return h("span", { "data-switch": props["aria-label"] }); } };
});
vi.mock("@/components/ConfirmDialog", () => ({ ConfirmDialog: (props: Record<string, unknown>) => { fixture.confirm = props; return null; } }));

const bot = (overrides: Partial<Bot> = {}) => ({ id: "b1", name: "Koda", ...overrides }) as Bot;
const ready = <T>(value: T) => ({ state: "ready", value });
const servers = [
  { name: "files", enabled: true, command: "/opt/bin/files-mcp", args: ["--token", "SECRET"], envKeys: ["API_KEY"] },
  { name: "docs", enabled: false, type: "http", url: "https://docs.example.com/mcp?key=SECRET", headerKeys: ["Authorization"] },
];

function render(bots: Bot[], slots: Record<number, unknown> = {}) {
  fixture.values = [];
  for (const [index, value] of Object.entries(slots)) fixture.values[Number(index)] = value;
  fixture.index = 0;
  fixture.switches = [];
  return renderToStaticMarkup(createElement(ToolsPanel, { bots }));
}
const switchFor = (label: string) => fixture.switches.find((props) => String(props["aria-label"]).includes(label))!;
const click = (props: Record<string, unknown>) => (props.onClick as () => void)();

beforeEach(() => {
  fixture.configured = true;
  fixture.dispatch.mockReset();
  fixture.confirm = null;
});

describe("IDE tools panel", () => {
  it("shows loading states, then an empty MCP list", () => {
    const loading = render([bot()]);
    expect(loading).toContain("Loading MCP servers…");
    expect(loading).toContain("Loading connected apps…");
    expect(render([bot()], { 1: ready([]) })).toContain("No MCP servers yet");
  });

  it("asks for a blob when none is bound", () => {
    expect(render([])).toContain("Pick who works on this project");
  });

  it("shows load errors with a retry", () => {
    const html = render([bot()], { 1: { state: "error", message: "offline" }, 3: { state: "error", message: "gone" } });
    expect(html).toContain("MCP servers could not be loaded: offline");
    expect(html).toContain("Connected apps could not be loaded: gone");
    expect(html).toContain("Retry");
  });

  it("lists servers without their arguments, env, headers or address details", () => {
    const html = render([bot()], { 1: ready(servers) });
    expect(html).toContain("files");
    expect(html).toContain("files-mcp");
    expect(html).toContain("docs.example.com");
    expect(html).not.toMatch(/SECRET|API_KEY|Authorization|\/mcp\?/);
    expect(switchFor("files").checked).toBe(true);
    expect(switchFor("docs").disabled).toBe(true);
  });

  it("flips a server through the bot's updateBot action", () => {
    render([bot()], { 1: ready(servers) });
    click(switchFor("files"));
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "updateBot", botId: "b1", patch: { mcpServers: [] } });
  });

  it("locks the MCP switches while the blob is working, like its Access settings", () => {
    const html = render([bot({ busy: true })], { 1: ready(servers) });
    expect(switchFor("files").disabled).toBe(true);
    click(switchFor("files"));
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(html).toContain("Wait until this bot finishes");
  });

  it("says when connected apps are not set up or off for this blob", () => {
    fixture.configured = false;
    expect(render([bot()])).toContain("Connected apps are not set up");
    fixture.configured = true;
    const html = render([bot({ composio: false })], { 3: ready({ connected: ["gmail"], authoritative: true, listed: null }) });
    expect(html).toContain("off for this blob");
    expect(switchFor("gmail").disabled).toBe(true);
  });

  it("confirms before the first app is switched off, then writes the others out", () => {
    render([bot()], { 3: ready({ connected: ["gmail", "slack"], authoritative: true, listed: { gmail: [1, 2] } }) });
    click(switchFor("gmail"));
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(fixture.values[4]).toBe("gmail");
    render([bot()], { 3: ready({ connected: ["gmail", "slack"], authoritative: true, listed: null }), 4: "gmail" });
    expect(fixture.confirm?.open).toBe(true);
    (fixture.confirm!.onConfirm as () => void)();
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "updateBot", botId: "b1", patch: { connectorTools: { slack: { tools: "*" } } } });
  });

  it("switches an app with a grants record directly, and locks switches on an unsure account list", () => {
    render([bot({ connectorTools: { gmail: { tools: "*" } } })], { 3: ready({ connected: ["gmail", "slack"], authoritative: true, listed: null }) });
    click(switchFor("slack"));
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "updateBot", botId: "b1", patch: { connectorTools: { gmail: { tools: "*" }, slack: { tools: "*" } } } });
    const html = render([bot()], { 3: ready({ connected: ["gmail"], authoritative: false, listed: null }) });
    expect(html).toContain("could not be read");
    expect(switchFor("gmail").disabled).toBe(true);
  });

  it("follows the picked room member", () => {
    const html = render([bot(), bot({ id: "b2", name: "Nova" })], { 0: "b2", 1: ready(servers) });
    expect(html).toContain("Nova");
    click(switchFor("files"));
    expect(fixture.dispatch).toHaveBeenCalledWith(expect.objectContaining({ botId: "b2" }));
  });
});
