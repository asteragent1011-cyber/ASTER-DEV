import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigStatus } from "@/state/store";
import { ClefRoomsCard, DecisionModelSettings, deciderFailureText } from "./DecisionModelSettings";
import { Switch } from "./SettingsPrimitives";

const fixture = vi.hoisted(() => ({
  values: [] as unknown[], index: 0,
  config: null as ConfigStatus | null,
  api: vi.fn(), dispatch: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = initial;
    return [fixture.values[index], (next: unknown) => { fixture.values[index] = next; }];
  },
}));
vi.mock("@/state/store", () => ({
  api: fixture.api,
  useStore: () => ({ state: { config: fixture.config }, dispatch: fixture.dispatch }),
}));

const KEY = "tsk_ui_secret_key_value";
type Node = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function nodes(value: ReactNode): Node[] {
  return Children.toArray(value).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const node = child as Node;
    return [node, ...nodes(node.props.children)];
  });
}
function render() {
  let tree: ReactNode = null;
  function Capture() { fixture.index = 0; tree = DecisionModelSettings(); return tree; }
  const html = renderToStaticMarkup(createElement(Capture));
  const all = nodes(tree);
  const byTestId = (id: string) => all.filter((node) => node.props["data-testid"] === id);
  return {
    html,
    switches: all.filter((node) => node.type === Switch),
    master: byTestId("decider-master")[0]!,
    clefMaster: byTestId("decider-clef-master")[0]!,
    job: byTestId("decider-job-roomRouting")[0]!,
    save: byTestId("decider-save")[0]!,
    test: byTestId("decider-test")[0]!,
    input: all.find((node) => node.type === "input" && node.props["aria-label"] === "Jev API key")!,
    jevStatus: byTestId("decider-status")[0]!,
    clefStatus: byTestId("decider-clef-status")[0]!,
    clefAccountId: byTestId("decider-clef-account-id")[0]!,
    clefToken: byTestId("decider-clef-token")[0]!,
    clefSave: byTestId("decider-clef-save")[0]!,
    clefTest: byTestId("decider-clef-test")[0]!,
  };
}
const click = (node: Node) => (node.props.onClick as () => void)();
const type = (node: Node, value: string) => (node.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const status = (decider: NonNullable<ConfigStatus["decider"]>) => ({ decider } as ConfigStatus);

beforeEach(() => {
  fixture.values = [];
  fixture.config = status({ provider: "jev", configured: false, enabled: false, jobs: { roomRouting: true } });
  fixture.api.mockReset();
  fixture.dispatch.mockReset().mockImplementation(({ config }: { config: ConfigStatus }) => { fixture.config = config; });
  vi.stubGlobal("window", {});
});

describe("DecisionModelSettings", () => {
  it("explains itself, then the switches, the keys, and what it decides", () => {
    const view = render();
    const order = [
      "A fast decision model that picks things for your bots",
      "Use Jev for fast decisions",
      "Use Clef-Flash for fast decisions",
      "Jev API key",
      "Cloudflare Clef-Flash",
      "What it decides",
      "Who answers in rooms",
    ].map((text) => view.html.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(view.html).toContain("Not connected");
    expect(view.html).toContain('href="https://typesafe.ai"');
    expect(view.html).toContain('href="https://dash.cloudflare.com/profile/api-tokens"');
    // the switches stay off, and cannot be turned on, while no key is saved
    expect(view.master.props.checked).toBe(false);
    expect(view.master.props.disabled).toBe(true);
    expect(view.clefMaster.props.checked).toBe(false);
    expect(view.clefMaster.props.disabled).toBe(true);
    expect(view.html).toContain("Save a key below to turn this on.");
  });

  it("lists the coming-soon jobs with no switch", () => {
    const view = render();
    for (const label of ["Browser clicks", "Tool selection", "Where work runs"]) expect(view.html).toContain(label);
    expect(view.html.match(/Coming soon/g)).toHaveLength(3);
    // Jev switch, Clef switch, and the room job switch
    expect(view.switches).toHaveLength(3);
  });

  it("every button shows a pointer cursor", () => {
    const view = render();
    for (const node of [view.save, view.test, view.master, view.clefMaster, view.clefSave, view.clefTest, view.job]) {
      expect(String(node.props.className)).toContain("cursor-pointer");
    }
  });

  it("saves the key, shows Connected, and never renders the key back", async () => {
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } }));
    type(render().input, KEY);
    click(render().save);
    await flush();
    expect(fixture.api).toHaveBeenCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { key: KEY } }) });
    const view = render();
    expect(view.html).toContain("Connected");
    expect(view.html).not.toContain(KEY);
    expect(view.input.props.value).toBe("");
    expect(view.master.props.checked).toBe(true);
  });

  it("the master switches and the job switch patch the config", async () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValue(fixture.config);
    click(render().master);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { enabled: false } }) });

    fixture.config = status({ provider: "clef-flash", configured: true, clefConfigured: true, enabled: false, jobs: { roomRouting: true } });
    click(render().clefMaster);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { provider: "clef-flash", enabled: true } }) });

    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    click(render().job);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { jobs: { roomRouting: false } } }) });
  });

  it("saves Clef credentials and tests Clef-Flash", async () => {
    fixture.api.mockResolvedValueOnce(status({
      provider: "clef-flash",
      configured: true,
      clefConfigured: true,
      clefAccountId: "cf_acc_123",
      enabled: true,
      jobs: { roomRouting: true },
    }));
    type(render().clefAccountId, "cf_acc_123");
    type(render().clefToken, "cf_token_secret");
    click(render().clefSave);
    await flush();
    expect(fixture.api).toHaveBeenCalledWith("/api/config", {
      method: "PUT",
      body: JSON.stringify({ decider: { cloudflareAccountId: "cf_acc_123", provider: "clef-flash", cloudflareToken: "cf_token_secret" } }),
    });

    fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 250 });
    click(render().clefTest);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", {
      method: "POST",
      body: JSON.stringify({ provider: "clef-flash" }),
    });
    expect(render().html).toContain("Clef-Flash answered in 250 ms.");
  });

  it("Test shows the result: how fast on success, a fixed sentence on failure", async () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 342 });
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenCalledWith("/api/decider/test", { method: "POST", body: "{}" });
    expect(render().html).toContain("Jev answered in 342 ms.");

    fixture.api.mockResolvedValueOnce({ ok: false, reason: "rejected", status: 401 });
    type(render().input, "tsk_draft");
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: JSON.stringify({ key: "tsk_draft" }) });
    expect(render().html).toContain("Jev rejected this key. Check it at typesafe.ai.");
  });

  it("shows Cloud Pro's included decisions as included, on, with nothing to clear", () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    const view = render();
    expect(view.html).toContain("Included with Cloud Pro");
    expect(view.html).not.toContain("Connected");
    expect(view.jevStatus.props.children).toBe("Included with Cloud Pro");
    expect(view.html).not.toContain("Save a key below to turn this on.");
    expect(view.master.props.checked).toBe(true);
    expect(view.master.props.disabled).toBe(false);
    expect(view.job.props.checked).toBe(true);
    // no saved key: nothing to clear or replace, and Save waits for a pasted key
    expect(view.html).not.toContain("Clear");
    expect(view.html).not.toContain("Remove the saved key");
    expect(view.save.props.disabled).toBe(true);
    expect(view.input.props.placeholder).toBe("Paste your TypeSafe API key");
    expect(view.test.props.disabled).toBe(false);
  });

  it("with an own key saved as well, shows Connected and offers Clear, as without Cloud Pro", () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    const view = render();
    expect(view.html).toContain("Connected");
    expect(view.html).not.toContain("Included with Cloud Pro");
    expect(view.html).toContain("Clear");
    expect(view.save.props.disabled).toBe(false);
  });

  it("can be switched off, and a pasted own key is saved to replace it", async () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: true, included: true, enabled: false, jobs: { roomRouting: true } }));
    click(render().master);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { enabled: false } }) });
    expect(render().master.props.checked).toBe(false);
    // an empty Save never clears the included decisions
    click(render().save);
    await flush();
    expect(fixture.api).toHaveBeenCalledTimes(1);
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } }));
    type(render().input, KEY);
    click(render().save);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { key: KEY } }) });
    expect(render().html).toContain("Connected");
  });

  it("Test checks the included decisions, and says what a refusal from Cloud Pro means", async () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 210 });
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: "{}" });
    expect(render().html).toContain("Jev answered in 210 ms.");
    for (const [result, text] of [
      [{ ok: false, reason: "http_error", status: 402 }, "Decisions are included with an active Cloud Pro subscription."],
      [{ ok: false, reason: "rate_limited", status: 429 }, "Cloud Pro decisions are busy or used up for this month. Try again later."],
      [{ ok: false, reason: "rejected", status: 401 }, "Cloud Pro did not accept this machine&#x27;s decisions. Try again later."],
    ] as const) {
      fixture.api.mockResolvedValueOnce(result);
      click(render().test);
      await flush();
      expect(render().html).toContain(text);
      expect(render().html).not.toContain("typesafe.ai.");
    }
    // a pasted draft is the person's own key, tested at Jev
    fixture.api.mockResolvedValueOnce({ ok: false, reason: "rejected", status: 401 });
    type(render().input, "tsk_draft");
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: JSON.stringify({ key: "tsk_draft" }) });
    expect(render().html).toContain("Jev rejected this key. Check it at typesafe.ai.");
  });

  it("maps every failure to a fixed sentence", () => {
    expect(deciderFailureText({ reason: "overloaded" })).toBe("Jev is overloaded right now. Try again shortly.");
    expect(deciderFailureText({ reason: "http_error", status: 500 })).toBe("Jev returned an unexpected error (HTTP 500).");
    expect(deciderFailureText({ reason: "something-new" })).toBe("The test did not finish. Try again.");
  });
});

describe("Clef rooms card", () => {
  function renderCard() {
    let tree: ReactNode = null;
    function Capture() { fixture.index = 0; tree = ClefRoomsCard(); return tree; }
    const html = renderToStaticMarkup(createElement(Capture));
    const all = nodes(tree);
    const byTestId = (id: string) => all.find((node) => node.props["data-testid"] === id)!;
    return {
      html,
      ollama: byTestId("clef-engine-ollama"),
      clefFlash: byTestId("clef-engine-clef-flash"),
      url: byTestId("clef-ollama-url"),
      find: byTestId("clef-ollama-find"),
      model: byTestId("clef-ollama-model"),
      save: byTestId("clef-ollama-save"),
      test: byTestId("clef-rooms-test"),
      status: byTestId("clef-rooms-status"),
    };
  }

  it("defaults to the local model and says what it needs", () => {
    const card = renderCard();
    expect(card.ollama.props["aria-checked"]).toBe(true);
    expect(card.html).toContain("Pick a local model and save it.");
    expect(card.html).toContain("Room messages stay on this computer or your own network.");
    expect(card.save.props.disabled).toBe(true);
    expect(card.test.props.disabled).toBe(true);
  });

  it("finds the local models, saves the chosen one, then tests it", async () => {
    fixture.api.mockResolvedValueOnce({ ok: true, url: "http://127.0.0.1:11434", models: ["llama3.2:1b", "qwen3:4b"] });
    type(renderCard().url, "http://127.0.0.1:11434");
    click(renderCard().find);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith(`/api/decider/ollama/models?url=${encodeURIComponent("http://127.0.0.1:11434")}`);
    expect(renderCard().html).toContain('<option value="qwen3:4b">qwen3:4b</option>');
    // the first model is chosen until the person picks another
    type(renderCard().model, "qwen3:4b");

    fixture.api.mockResolvedValueOnce(status({
      provider: "jev", configured: false, enabled: false, jobs: { roomRouting: true },
      clefReady: true, ollamaUrl: "http://127.0.0.1:11434", ollamaModel: "qwen3:4b",
    }));
    click(renderCard().save);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", {
      method: "PUT",
      body: JSON.stringify({ decider: { ollamaUrl: "http://127.0.0.1:11434", ollamaModel: "qwen3:4b", clefEngine: "ollama" } }),
    });
    expect(renderCard().html).toContain("Ready");

    fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 180 });
    click(renderCard().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: JSON.stringify({ provider: "ollama" }) });
    expect(renderCard().html).toContain("The local model answered in 180 ms.");
  });

  it("says a public address is refused, in its own words", async () => {
    fixture.api.mockResolvedValueOnce({ ok: false, reason: "not_local" });
    type(renderCard().url, "https://ollama.example.com");
    click(renderCard().find);
    await flush();
    expect(renderCard().html).toContain("Use an address on this computer or your private network.");
  });

  it("switches the engine to Clef-Flash, which uses the Cloudflare credentials above", async () => {
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: false, enabled: false, jobs: { roomRouting: true }, clefEngine: "clef-flash" }));
    click(renderCard().clefFlash);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { clefEngine: "clef-flash" } }) });
    const card = renderCard();
    expect(card.clefFlash.props["aria-checked"]).toBe(true);
    expect(card.html).toContain("Save a Cloudflare Account ID and API token above.");
    expect(card.test.props.disabled).toBe(true);
  });
});
