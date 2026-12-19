import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

// Auto model on a real server with the fake engine: what the engine is started
// with must always be a model the person checked.
const CODER = { instanceId: "claude", model: "claude-sonnet-5-5" };
const THINKER = { instanceId: "claude", model: "claude-opus-5-5" };
const UNCHECKED = { instanceId: "claude", model: "claude-haiku-4-5" };

it("runs every turn of a bot on Auto with a checked model, and none once nothing is checked", async () => {
  const fixture = await launchVerificationServer();
  const api = async (method: string, path: string, body?: unknown, status?: number) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json() as any;
    if (status) expect(response.status, JSON.stringify(result)).toBe(status);
    else expect(response.ok, JSON.stringify(result)).toBe(true);
    return result;
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  const wait = async (botId: string, threadId: string) =>
    expect((await control(["wait", "--bot", botId, "--task", threadId, "--timeout", "30"])).status).toBe("settled");
  const ranWith = () => {
    const { argv } = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8"));
    return argv[argv.indexOf("--model") + 1] as string;
  };
  const readBot = async (id: string) => ((await api("GET", "/api/bots")).bots as any[]).find((bot) => bot.id === id);
  const taskOf = async (botId: string, threadId: string) => (await readBot(botId)).tasks.find((task: any) => task.threadId === threadId);
  const pool = (enabledModels: unknown[], rest = {}) => api("PUT", "/api/config", { autoPool: { enabledModels, strategy: "smart", ...rest } });

  try {
    const { bot } = await api("POST", "/api/bots", { name: "Auto helper", title: "Helper", modelSelection: UNCHECKED });
    const route = `/api/bots/${bot.id}/tasks/${bot.threadId}`;
    const messages = `/api/bots/${bot.id}/messages`;

    // Auto needs a pool, and the pool only takes what it understands.
    expect((await api("GET", "/api/config")).autoPool).toEqual({ enabledModels: [], strategy: "smart", routerModel: null });
    expect((await api("PATCH", route, { modelSelection: { ...UNCHECKED, auto: true } }, 400)).error).toContain("Auto model");
    await api("PUT", "/api/config", { autoPool: { enabledModels: [CODER, CODER], strategy: "smart" } }, 400);
    await api("PUT", "/api/config", { autoPool: { enabledModels: [CODER], strategy: "cheapest" } }, 400);
    expect((await api("PUT", "/api/config", { autoPool: { enabledModels: [CODER], strategy: "smart", routerModel: CODER } }, 400)).error).toContain("sorting model");
    // Clef-Flash needs its Cloudflare account first.
    expect((await api("PUT", "/api/config", { autoPool: { enabledModels: [CODER], strategy: "smart", routerModel: { instanceId: "clef", model: "clef-flash" } } }, 400)).error).toContain("Clef-Flash is not set up");
    await pool([CODER, THINKER]);
    await api("PATCH", route, { modelSelection: { ...UNCHECKED, auto: true } });

    // Each prompt goes to the model that fits it, in one conversation.
    await api("POST", messages, { text: "Fix the bug in server/index.ts", threadId: bot.threadId });
    await wait(bot.id, bot.threadId);
    expect(ranWith()).toBe(CODER.model);
    expect((await taskOf(bot.id, bot.threadId)).modelSelection).toEqual({ ...CODER, auto: true });
    // Auto timed the model's first output on this real turn, for later picks.
    expect(readFileSync(fixture.info.logPath, "utf8")).toMatch(/\[auto-model\] first output claude\/claude-sonnet-5-5: \d+ ms\n/);
    // Settings reads it, and it is saved for the next start.
    expect((await api("GET", "/api/auto-model/speeds")).speeds).toEqual([{ ...CODER, firstOutputMs: expect.any(Number) }]);
    expect((await api("GET", "/api/auto-model/speeds"))).toHaveProperty("lastSort");
    expect(JSON.parse(readFileSync(`${fixture.info.dataDir}/auto-model-speed.json`, "utf8"))).toEqual([{ ...CODER, firstOutputMs: expect.any(Number) }]);
    await api("POST", messages, { text: "Compare renting with buying a flat", threadId: bot.threadId });
    await wait(bot.id, bot.threadId);
    expect(ranWith()).toBe(THINKER.model);
    const replies = (await readBot(bot.id)).messages.filter((message: any) => message.engine);
    expect(replies.map((message: any) => [message.engine.model, message.engine.auto])).toEqual([[CODER.model, true], [THINKER.model, true]]);

    // Two messages at once: one starts the turn, the other joins or waits for it.
    const sent = await Promise.all(["hello there", "and one more thing"].map((text) => api("POST", messages, { text, threadId: bot.threadId })));
    expect(sent.filter((receipt) => receipt.queued || receipt.steered)).toHaveLength(1);
    const said = async () => (await readBot(bot.id)).messages.filter((message: any) => message.role === "user").map((message: any) => message.text);
    await expect.poll(said, { timeout: 30_000 }).toEqual(expect.arrayContaining(["hello there", "and one more thing"]));
    await wait(bot.id, bot.threadId);

    // Unchecking the last pick moves the thread off it, even for "go on".
    await pool([CODER]);
    await api("POST", messages, { text: "go on", threadId: bot.threadId });
    await wait(bot.id, bot.threadId);
    expect(ranWith()).toBe(CODER.model);

    // Nothing checked: refused with the reason, and no engine started.
    const before = readFileSync(fixture.fixtureDumpPath, "utf8");
    await pool([]);
    expect((await api("POST", messages, { text: "hello", threadId: bot.threadId }, 409)).error).toContain("no models to choose from");
    expect(readFileSync(fixture.fixtureDumpPath, "utf8")).toBe(before);

    // Choosing a model by hand leaves Auto.
    await api("PATCH", route, { modelSelection: UNCHECKED });
    await api("POST", messages, { text: "hello", threadId: bot.threadId });
    await wait(bot.id, bot.threadId);
    expect(ranWith()).toBe(UNCHECKED.model);
  } finally {
    await fixture.close();
  }
}, 180_000);

it("picks for a bot on Auto that answers in a room, and says why when it cannot", async () => {
  const fixture = await launchVerificationServer();
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json() as any;
    expect(response.ok, JSON.stringify(result)).toBe(true);
    return result;
  };
  const pool = (enabledModels: unknown[]) => api("PUT", "/api/config", { autoPool: { enabledModels, strategy: "smart" } });
  try {
    await pool([CODER, THINKER]);
    const { bot } = await api("POST", "/api/bots", { name: "Room helper", title: "Helper", modelSelection: { ...UNCHECKED, auto: true } });
    const { group } = await api("POST", "/api/groups", { name: "Auto room", memberIds: [bot.id] });
    await api("PATCH", `/api/groups/${group.id}/setup`, { action: "complete", cwd: null, bulletin: "", defaultResponder: { kind: "member", botId: bot.id } });
    const room = async () => ((await api("GET", "/api/bots?messages=200")).groups as any[]).find((each) => each.id === group.id);
    const lines = async () => (await room()).messages as any[];
    await api("POST", `/api/groups/${group.id}/messages`, { text: "Compare renting with buying a flat" });
    await expect.poll(async () => (await lines()).find((line) => line.engine)?.engine, { timeout: 30_000 }).toMatchObject({ model: THINKER.model, auto: true });

    await pool([]);
    await expect.poll(async () => Boolean((await room()).working), { timeout: 30_000 }).toBe(false);
    await api("POST", `/api/groups/${group.id}/messages`, { text: "hello" });
    await expect.poll(async () => (await lines()).at(-1)?.tool?.name, { timeout: 30_000 }).toContain("no models to choose from");
    expect((await lines()).filter((line) => line.engine)).toHaveLength(1);
  } finally {
    await fixture.close();
  }
}, 180_000);
