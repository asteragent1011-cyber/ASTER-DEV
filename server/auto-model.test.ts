import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutoPool } from "../shared/auto-pool.ts";
import { continuesConversation, createAutoModelRouter, promptKind, type AutoModelRequest } from "./auto-model.ts";
import type { ProviderInstance, ProviderSnapshot } from "./contracts.ts";

const CODER = { instanceId: "claude", model: "claude-sonnet-5-5" };
const THINKER = { instanceId: "claude", model: "claude-opus-5-5" };
const QUICK = { instanceId: "gemini", model: "gemini-3.8-flash" };
const UNCHECKED = { instanceId: "claude", model: "claude-haiku-5-5" };

type FakeOptions = { snapshot?: () => Promise<ProviderSnapshot>; images?: boolean; generateText?: ProviderInstance["generateText"]; enabled?: boolean; custom?: boolean };

function fakeInstance(instanceId: string, models: string[], options: FakeOptions = {}): ProviderInstance {
  return {
    instanceId, driverKind: instanceId, displayName: instanceId, enabled: options.enabled ?? true,
    models: { default: models[0]!, options: models.map((id) => ({ id, label: id, ...(options.custom ? { custom: true } : {}) })) },
    adapter: { capabilities: { images: options.images === true } },
    snapshot: options.snapshot ?? (async () => ({ state: "available", authenticated: true })),
    ...(options.generateText ? { generateText: options.generateText, generateTextModels: true } : {}),
  } as unknown as ProviderInstance;
}

function setup(pool: Partial<AutoPool>, engines: Record<string, FakeOptions> = {}, extra: { ollamaUrl?: string; routerTimeoutMs?: number; now?: () => number } = {}) {
  const saved: AutoPool = { enabledModels: [CODER, THINKER, QUICK], strategy: "smart", ...pool };
  const instances = new Map([
    ["claude", fakeInstance("claude", [CODER.model, THINKER.model, UNCHECKED.model], engines.claude)],
    ["gemini", fakeInstance("gemini", [QUICK.model], engines.gemini)],
    ["sorter", fakeInstance("sorter", ["tiny"], engines.sorter)],
  ]);
  const router = createAutoModelRouter({
    pool: () => saved, instance: (id) => instances.get(id) ?? null,
    ollamaUrl: (id) => id === "sorter" ? extra.ollamaUrl : undefined,
    routerTimeoutMs: extra.routerTimeoutMs, now: extra.now,
  });
  const route = (text: string, request: Partial<AutoModelRequest> = {}) => router.route({ text, current: UNCHECKED, ...request });
  return { saved, instances, router, route };
}

describe("reading a prompt", () => {
  it.each([
    ["Fix the bug in server/index.ts", "code"],
    ["```\nboom\n```", "code"],
    ["Why does this function crash?", "code"],
    ["Compare renting with buying a flat", "reasoning"],
    ["hi", "fast"],
    ["Translate good night to French", "fast"],
    ["Write a poem about rain", "general"],
  ])("%j is %s", (text, kind) => expect(promptKind(text)).toBe(kind));

  it("knows a reply that continues the conversation", () => {
    expect(continuesConversation("yes go ahead")).toBe(true);
    expect(continuesConversation("continue")).toBe(true);
    expect(continuesConversation("no, why would that work?")).toBe(false);
    expect(continuesConversation("nobody answered the door")).toBe(false);
  });
});

describe("Clef-Flash as the sorting model", () => {
  const CLEF = { instanceId: "clef", model: "clef-flash" };
  const make = (clef: Parameters<typeof createAutoModelRouter>[0]["clef"]) => {
    const instances = new Map([
      ["claude", fakeInstance("claude", [CODER.model, THINKER.model])],
      ["gemini", fakeInstance("gemini", [QUICK.model])],
    ]);
    return createAutoModelRouter({
      pool: () => ({ enabledModels: [CODER, THINKER, QUICK], strategy: "smart", routerModel: CLEF }),
      instance: (id) => instances.get(id) ?? null, ollamaUrl: () => undefined, clef,
    });
  };
  const choice = (kind: string, pTop = 0.9) => ({ ok: true as const, answers: { kind: { type: "choice" as const, choice: kind, pTop, margin: 0.5, probabilities: {} } } });

  it("sorts with Clef's answer, sending only the message", async () => {
    const asked: unknown[] = [];
    const router = make(async (request) => { asked.push(request.state); return choice("reasoning"); });
    expect(await router.route({ text: "write me a poem", current: UNCHECKED })).toMatchObject({ selection: THINKER, kind: "reasoning", by: "router" });
    expect(asked).toEqual([{ message: "write me a poem" }]);
  });

  it("remembers whether the sorting model or the rules sorted the last message", async () => {
    const answered = make(async () => choice("reasoning"));
    expect(answered.lastSort()).toBeNull();
    await answered.route({ text: "write me a poem", current: UNCHECKED });
    expect(answered.lastSort()).toMatchObject({ by: "router", kind: "reasoning" });
    const down = make(async () => null);
    await down.route({ text: "hello", current: UNCHECKED });
    expect(down.lastSort()).toMatchObject({ by: "rules", kind: "fast" });
  });

  it("falls back to the rules when Clef is not set up, unsure or down", async () => {
    for (const clef of [async () => null, async () => choice("reasoning", 0.3), async () => ({ ok: false as const, reason: "unreachable" as const }), async () => { throw new Error("boom"); }]) {
      expect(await make(clef).route({ text: "hello", current: UNCHECKED })).toMatchObject({ selection: QUICK, kind: "fast", by: "rules" });
    }
  });
});

describe("measured speed", () => {
  const SLOW_LOCAL = { instanceId: "gemini", model: "gemini-3.8-flash" };
  const FAST_CLOUD = { instanceId: "claude", model: "claude-haiku-5-5" };

  it("passes over a model measured too slow for the kind of work, while a quicker one can do it", async () => {
    const { router, route } = setup({ enabledModels: [SLOW_LOCAL, FAST_CLOUD] });
    expect(await route("hi", { current: CODER })).toMatchObject({ selection: SLOW_LOCAL, kind: "fast" });
    router.recordFirstOutput(SLOW_LOCAL, 55_000); // a person stopped it after 55 s
    expect(await route("hi", { current: SLOW_LOCAL })).toMatchObject({ selection: FAST_CLOUD, kind: "fast" });
    // still good enough for slow, careful work
    router.recordFirstOutput(FAST_CLOUD, 2_000);
    expect(await route("Write a poem about rain", { current: CODER })).toMatchObject({ kind: "general" });
  });

  it("prefers the quicker of two equal models, and keeps a model when every one is slow", async () => {
    const OTHER_FAST = { instanceId: "claude", model: "claude-sonnet-5-5", strengths: ["fast" as const] };
    const { router, route } = setup({ enabledModels: [QUICK, OTHER_FAST] });
    router.recordFirstOutput(QUICK, 6_000);
    router.recordFirstOutput(OTHER_FAST, 1_500);
    expect(await route("hi", { current: CODER })).toMatchObject({ selection: { instanceId: "claude", model: "claude-sonnet-5-5" } });
    router.recordFirstOutput(QUICK, 90_000);
    router.recordFirstOutput(OTHER_FAST, 90_000);
    expect((await route("hi", { current: CODER })).ok).toBe(true);
  });

  it("keeps a local model not timed yet off quick and everyday work while a cloud model can do it", async () => {
    const LOCAL = { instanceId: "gemini", model: "gemini-3.8-flash" };
    const { route, instances } = setup({ enabledModels: [LOCAL, FAST_CLOUD] });
    (instances.get("gemini") as { driverKind: string }).driverKind = "ollama";
    expect(await route("hi", { current: CODER })).toMatchObject({ selection: FAST_CLOUD, kind: "fast" });
    // alone in the pool it still runs: slow beats nothing
    const alone = setup({ enabledModels: [LOCAL] });
    (alone.instances.get("gemini") as { driverKind: string }).driverKind = "ollama";
    expect(await alone.route("hi", { current: CODER })).toMatchObject({ selection: LOCAL });
  });

  it("saves every measurement and starts from what was saved", async () => {
    let saved: Array<{ instanceId: string; model: string; firstOutputMs: number }> = [];
    const speeds = { load: () => saved, save: (all: typeof saved) => { saved = all; } };
    const first = createAutoModelRouter({ pool: () => ({ enabledModels: [], strategy: "smart" }), instance: () => null, ollamaUrl: () => undefined, speeds });
    first.recordFirstOutput(QUICK, 40_000);
    first.recordFirstOutput(QUICK, 20_000);
    expect(saved).toEqual([{ ...QUICK, firstOutputMs: 30_000 }]);
    const restarted = createAutoModelRouter({ pool: () => ({ enabledModels: [], strategy: "smart" }), instance: () => null, ollamaUrl: () => undefined, speeds });
    expect(restarted.speeds()).toEqual([{ ...QUICK, firstOutputMs: 30_000 }]);
  });

  it("smooths one slow turn instead of judging a model on it alone", async () => {
    const { router, route } = setup({ enabledModels: [QUICK, FAST_CLOUD] });
    router.recordFirstOutput(QUICK, 2_000);
    router.recordFirstOutput(QUICK, 12_000); // running time 7 s: still within the fast budget
    expect(await route("hi", { current: CODER })).toMatchObject({ selection: QUICK });
  });
});

describe("smart", () => {
  it("picks the model whose strength matches the prompt", async () => {
    const { route } = setup({});
    expect(await route("Refactor this function")).toMatchObject({ selection: { ...CODER, auto: true }, kind: "code", by: "rules" });
    expect(await route("Compare these two strategies")).toMatchObject({ selection: THINKER, kind: "reasoning" });
    expect(await route("hello")).toMatchObject({ selection: QUICK, kind: "fast" });
    // everyday work does not go to the heaviest model
    expect(await route("Write a poem about rain", { current: THINKER })).toMatchObject({ selection: CODER, kind: "general" });
  });

  it("stays put between equals, and for a reply that continues", async () => {
    const { route } = setup({});
    expect(await route("Refactor this function", { current: THINKER })).toMatchObject({ selection: THINKER });
    expect(await route("ok go on", { current: THINKER })).toMatchObject({ selection: THINKER, by: "kept" });
    expect(await route("hello", { current: THINKER, keepCurrent: true })).toMatchObject({ selection: THINKER, by: "kept" });
  });

  it("prefers a model that can see when the message has images", async () => {
    const { route } = setup({}, { gemini: { images: true } });
    expect(await route("Refactor this function", { images: true })).toMatchObject({ selection: QUICK });
  });
});

describe("the allowlist", () => {
  it("never keeps or falls back to a model that is not checked", async () => {
    const { route, instances } = setup({});
    for (const text of ["ok go on", "hello", "Refactor this function"]) {
      const result = await route(text, { current: UNCHECKED, keepCurrent: true });
      expect(result.ok && result.selection.model).not.toBe(UNCHECKED.model);
    }
    instances.clear();
    expect(await route("hello")).toMatchObject({ ok: false, error: expect.stringContaining("None of your Auto models") });
  });

  it("refuses with an empty pool", async () => {
    expect(await setup({ enabledModels: [] }).route("hi")).toMatchObject({ ok: false, error: expect.stringContaining("no models to choose from") });
  });

  it("ignores a sorting reply that names a model", async () => {
    const generateText = vi.fn(async () => UNCHECKED.model);
    const { route } = setup({ routerModel: { instanceId: "sorter", model: "tiny" } }, { sorter: { generateText } });
    expect(await route("Refactor this function")).toMatchObject({ selection: CODER, by: "rules" });
    expect(generateText).toHaveBeenCalledOnce();
  });

  it.each([
    ["signed out", { snapshot: async () => ({ state: "available" as const, authenticated: false }) }],
    ["unavailable", { snapshot: async () => ({ state: "unavailable" as const }) }],
    ["unavailable", { snapshot: async () => { throw new Error("no binary"); } }],
    ["not set up", { enabled: false }],
  ])("passes over an engine that is %s", async (reason, claude) => {
    const { route } = setup({}, { claude });
    expect(await route("Refactor this function")).toMatchObject({ selection: QUICK });
    const only = setup({ enabledModels: [CODER] }, { claude });
    expect(await only.route("hi")).toMatchObject({ ok: false, error: expect.stringContaining(reason) });
  });

  it("uses a local model in a signed-out command-line engine", async () => {
    const { route } = setup({ enabledModels: [CODER] }, { claude: { custom: true, snapshot: async () => ({ state: "available", authenticated: false }) } });
    expect(await route("hi")).toMatchObject({ selection: CODER });
  });

  it("passes over a model its engine no longer offers, and one the chat may not use", async () => {
    const { route } = setup({ enabledModels: [{ instanceId: "claude", model: "retired" }, CODER, THINKER] });
    const result = await route("hi", { refusal: (selection) => selection.model === CODER.model ? "cannot use this chat" : undefined });
    expect(result).toMatchObject({ selection: THINKER });
  });

  it("checks a working engine again only after a while, a broken one at once", async () => {
    let clock = 0;
    const snapshot = vi.fn(async (): Promise<ProviderSnapshot> => ({ state: "unavailable" }));
    const { route } = setup({ enabledModels: [CODER] }, { claude: { snapshot } }, { now: () => clock });
    expect((await route("hi")).ok).toBe(false);
    snapshot.mockResolvedValue({ state: "available" });
    expect((await route("hi")).ok).toBe(true);
    await route("hi");
    expect(snapshot).toHaveBeenCalledTimes(2);
    clock = 61_000;
    await route("hi");
    expect(snapshot).toHaveBeenCalledTimes(3);
  });
});

describe("priority and round-robin", () => {
  it("takes the first usable model", async () => {
    const { route } = setup({ strategy: "priority", enabledModels: [QUICK, CODER] });
    expect(await route("Refactor this function")).toMatchObject({ selection: QUICK, by: "priority" });
  });

  it("takes turns in pool order, over the gaps", async () => {
    const { route } = setup({ strategy: "round-robin" });
    const models = async (count: number, request?: Partial<AutoModelRequest>) => {
      const seen: string[] = [];
      for (let turn = 0; turn < count; turn += 1) {
        const result = await route("ok", request);
        seen.push(result.ok ? result.selection.model : result.error);
      }
      return seen;
    };
    expect(await models(4)).toEqual([CODER.model, THINKER.model, QUICK.model, CODER.model]);
    expect(await models(3, { refusal: (selection) => selection.model === THINKER.model ? "no" : undefined }))
      .toEqual([QUICK.model, CODER.model, QUICK.model]);
  });
});

describe("the sorting model", () => {
  let server: Server | undefined;
  afterEach(async () => {
    const closing = server;
    server = undefined;
    if (closing) await new Promise<void>((resolve) => closing.close(() => resolve()));
  });
  const routerModel = { instanceId: "sorter", model: "tiny" };

  it("decides the kind of work, with the model the person chose", async () => {
    const generateText = vi.fn(async () => "Reasoning.\n");
    const { route } = setup({ routerModel }, { sorter: { generateText } });
    expect(await route("hello")).toMatchObject({ selection: THINKER, kind: "reasoning", by: "router" });
    expect(generateText).toHaveBeenCalledWith(expect.stringContaining("hello"), expect.objectContaining({ model: "tiny" }));
  });

  it.each([
    ["fails", async () => { throw new Error("down"); }],
    ["rambles", async () => "I think this is probably code"],
    ["hangs", () => new Promise<string>(() => {})],
  ])("leaves it to the rules when it %s", async (_, generateText) => {
    const { route } = setup({ routerModel }, { sorter: { generateText } }, { routerTimeoutMs: 20 });
    expect(await route("hello")).toMatchObject({ selection: QUICK, by: "rules" });
  });

  it("is not asked when there is nothing to choose", async () => {
    const generateText = vi.fn(async () => "code");
    const { route } = setup({ routerModel, enabledModels: [CODER] }, { sorter: { generateText } });
    expect((await route("hello")).ok).toBe(true);
    expect(generateText).not.toHaveBeenCalled();
  });

  it("asks Ollama for an answer bound to the four kinds", async () => {
    let asked: any;
    let confidence = 0.9;
    server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        asked = JSON.parse(raw);
        res.end(JSON.stringify({ message: { content: JSON.stringify({ answers: { kind: { choice: "code", confidence } } }) } }));
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const ollamaUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { route } = setup({ routerModel }, {}, { ollamaUrl });
    expect(await route("hello")).toMatchObject({ selection: CODER, by: "router" });
    expect(asked).toMatchObject({ model: "tiny", think: false });
    expect(asked.format.properties.answers.properties.kind.properties.choice.enum).toEqual(["code", "reasoning", "fast", "general"]);
    confidence = 0.2;
    expect(await route("hello")).toMatchObject({ selection: QUICK, by: "rules" });
  });

  it("loads an Ollama model that was too slow to answer, for the next message", async () => {
    const asked: string[] = [];
    server = createServer((req, res) => {
      asked.push(req.url!);
      if (req.url === "/api/generate") res.end("{}"); // the chat request never answers
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const ollamaUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { route } = setup({ routerModel }, {}, { ollamaUrl, routerTimeoutMs: 50 });
    expect(await route("hello")).toMatchObject({ selection: QUICK, by: "rules" });
    await expect.poll(() => asked).toEqual(["/api/chat", "/api/generate"]);
  });
});
