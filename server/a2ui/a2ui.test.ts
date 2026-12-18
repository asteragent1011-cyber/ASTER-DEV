// A2UI v1.0 in ASTER: strict Basic Catalog validation, the errors a model
// reads to correct itself, folding incremental updates into the stored card,
// fenced ```a2ui blocks, action resolution, and — against an isolated fake
// engine server — a submitted card reaching the bot as its next turn.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../../scripts/control-omb.ts";
import { A2UI_BASIC_CATALOG_ID } from "../../shared/a2ui/catalog.ts";
import { splitA2uiActionText } from "../../shared/a2ui/action.ts";
import type { WireMessage } from "../../shared/wire.ts";
import { parseA2uiActionRequest, resolveA2uiAction } from "./action.ts";
import { extractA2uiFences } from "./fence.ts";
import { A2uiStreamFilter } from "./stream-filter.ts";
import { checkA2ui, renderA2ui, type A2uiSurfaceStore } from "./surfaces.ts";
import { a2uiErrorReport, validateA2uiPayload } from "./validator.ts";
import { ideOpenTarget } from "../../shared/a2ui/ide-open.ts";
import { A2UI_IDE_PROMPT, a2uiPrompt } from "../system-prompt.ts";

const checkIn = (surfaceId = "checkin") => [{
  version: "1.0",
  createSurface: {
    surfaceId,
    catalogId: A2UI_BASIC_CATALOG_ID,
    components: [
      { id: "root", component: "Card", child: "col" },
      { id: "col", component: "Column", children: ["title", "mood", "energy", "note", "submit"] },
      { id: "title", component: "Text", text: { "@call": "formatString", args: { value: "Hi ${/name}, how was today?" } } },
      {
        id: "mood", component: "ChoicePicker", label: "Mood", displayStyle: "chips",
        options: [{ label: "Great", value: "great" }, { label: "Okay", value: "okay" }, { label: "Rough", value: "rough" }],
        value: { "@path": "/form/mood" },
        "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/form/mood" } } }, message: "Pick a mood." }],
      },
      { id: "energy", component: "Slider", label: "Energy", min: 0, max: 10, steps: 10, value: { "@path": "/form/energy" } },
      { id: "note", component: "TextField", label: "Note", value: { "@path": "/form/note" }, variant: "longText" },
      { id: "submit_label", component: "Text", text: "Log it" },
      {
        id: "submit", component: "Button", child: "submit_label", variant: "primary",
        action: { event: { name: "log_checkin", context: { mood: { "@path": "/form/mood" } } } },
      },
    ],
    dataModel: { name: "Sam", form: { mood: [], energy: 5, note: "" } },
  },
}];

const none = { existingSurface: () => undefined };

/** The store surface renderA2ui needs, in memory. */
function memoryStore(): A2uiSurfaceStore & { messages: WireMessage[]; patches: number } {
  const messages: WireMessage[] = [];
  let next = 0;
  return {
    messages,
    patches: 0,
    messagesFor: () => messages,
    appendMessage(_threadId, message) {
      const full = { ...message, id: `m${(next += 1)}`, at: next } as WireMessage;
      messages.push(full);
      return full;
    },
    patchMessage(_threadId, messageId, patch) {
      const index = messages.findIndex((message) => message.id === messageId);
      if (index === -1) return null;
      this.patches += 1;
      messages[index] = { ...messages[index]!, ...patch };
      return messages[index]!;
    },
  };
}

describe("A2UI v1.0 Basic Catalog validation", () => {
  it("accepts a catalog surface and folds it into one stored state", () => {
    const result = validateA2uiPayload(checkIn(), none);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const surface = result.surfaces.get("checkin")!;
    expect(surface.components.map((component) => component.id)).toContain("root");
    expect(surface.dataModel).toEqual({ name: "Sam", form: { mood: [], energy: 5, note: "" } });
  });

  it("accepts the shapes models actually send: a JSON string, one message, {messages}", () => {
    expect(validateA2uiPayload(JSON.stringify(checkIn()), none).ok).toBe(true);
    expect(validateA2uiPayload(checkIn()[0], none).ok).toBe(true);
    expect(validateA2uiPayload({ messages: checkIn() }, none).ok).toBe(true);
  });

  it("refuses anything outside the catalog with protocol-shaped errors a model can act on", () => {
    const bad = checkIn();
    const components = bad[0]!.createSurface.components as Array<Record<string, unknown>>;
    components.push(
      { id: "x1", component: "Badge", text: "new" },
      { id: "x2", component: "Text", text: "hi", onClick: "alert(1)" },
      { id: "x3", component: "TextField", label: "No value" },
      { id: "x4", component: "Image", url: "javascript:alert(1)" },
      { id: "x5", component: "Text", text: { "@call": "eval", args: {} } },
      { id: "x6", component: "TextField", label: "Zip", value: "", "@checks": [{ condition: { "@call": "regex", args: { value: "", pattern: "(a+)+$" } } }] },
    );
    const result = validateA2uiPayload(bad, none);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const messages = result.errors.map((error) => `${error.path} ${error.message}`).join("\n");
    expect(messages).toContain('Unknown component "Badge"');
    expect(messages).toContain('Unknown property "onClick"');
    expect(messages).toContain('TextField requires "value"');
    expect(messages).toContain("Media URLs must be");
    expect(messages).toContain('Unknown function "eval"');
    expect(messages).toContain("unsafe regex");
    for (const error of result.errors) {
      expect(error).toMatchObject({ code: "VALIDATION_FAILED", surfaceId: "checkin" });
      expect(error.path.startsWith("/0/createSurface/components/")).toBe(true);
    }
    const report = a2uiErrorReport(result.errors);
    expect(report).toMatch(/^A2UI_VALIDATION_FAILED/);
    expect(JSON.parse(report.slice(report.indexOf("\n") + 1))[0]).toMatchObject({ version: "1.0", error: { code: "VALIDATION_FAILED" } });
  });

  it("checks the tree: a root, real children, no cycles", () => {
    const noRoot = validateA2uiPayload([{ version: "1.0", createSurface: { surfaceId: "s", components: [{ id: "top", component: "Text", text: "x" }] } }], none);
    expect(!noRoot.ok && noRoot.errors[0]!.message).toContain('no component with id "root"');
    const missing = validateA2uiPayload([{ version: "1.0", createSurface: { surfaceId: "s", components: [{ id: "root", component: "Card", child: "ghost" }] } }], none);
    expect(!missing.ok && missing.errors[0]!.message).toContain('refers to "ghost"');
    const cycle = validateA2uiPayload([{ version: "1.0", createSurface: { surfaceId: "s", components: [
      { id: "root", component: "Column", children: ["a"] },
      { id: "a", component: "Card", child: "root" },
    ] } }], none);
    expect(!cycle.ok && cycle.errors[0]!.message).toContain("cycle");
  });

  it("refuses other catalogs, unsupported messages, bad JSON and prototype keys", () => {
    const other = validateA2uiPayload([{ version: "1.0", createSurface: { surfaceId: "s", catalogId: "evil.com:x" } }], none);
    expect(!other.ok && other.errors[0]!.code).toBe("UNSUPPORTED_CATALOG");
    const rpc = validateA2uiPayload([{ version: "1.0", callRendererFunction: { functionCallId: "1", callFunction: { "@call": "openUrl" } } }], none);
    expect(!rpc.ok && rpc.errors[0]!.code).toBe("UNSUPPORTED_MESSAGE");
    const json = validateA2uiPayload("[{not json", none);
    expect(!json.ok && json.errors[0]!.code).toBe("INVALID_JSON");
    const proto = validateA2uiPayload(JSON.parse('[{"version":"1.0","createSurface":{"surfaceId":"s","components":[{"id":"root","component":"Text","text":"x"}],"dataModel":{"__proto__":{"polluted":true}}}}]'), none);
    expect(proto.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const version = validateA2uiPayload([{ version: "0.9", createSurface: { surfaceId: "s" } }], none);
    expect(!version.ok && version.errors[0]!.path).toBe("/0/version");
  });
});

describe("A2UI dev cards in the IDE", () => {
  const openButton = (action: unknown) => [{
    version: "1.0",
    createSurface: {
      surfaceId: "tests",
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: "root", component: "List", children: { componentId: "open", path: "/failures" } },
        { id: "open_label", component: "Text", text: { "@path": "name" } },
        { id: "open", component: "Button", child: "open_label", variant: "borderless", action },
      ],
      dataModel: { failures: [{ name: "adds", file: "src/sum.test.ts", line: 12 }] },
    },
  }];
  const messagesOf = (action: unknown) => {
    const result = validateA2uiPayload(openButton(action), none);
    return result.ok ? "" : result.errors.map((error) => `${error.path} ${error.message}`).join("\n");
  };

  it("accepts ide.open with a workspace path, an optional line, or bindings", () => {
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "src/sum.ts", line: 4 } } })).toBe("");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "./README.md" } } })).toBe("");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: { "@path": "file" }, line: { "@path": "line" } } } })).toBe("");
  });

  it("refuses ide.open outside the workspace, with a bad line, unknown args, or as an event", () => {
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "/etc/passwd" } } })).toContain("relative to the workspace");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "C:\\x.ts" } } })).toContain("relative to the workspace");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "src/../../x" } } })).toContain("no ..");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "" } } })).toContain("non-empty");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "a.ts", line: 0 } } })).toContain("line must be a whole number");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "a.ts", line: 2.5 } } })).toContain("line must be a whole number");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { line: 3 } } })).toContain("requires args.path");
    expect(messagesOf({ functionCall: { "@call": "ide.open", args: { path: "a.ts", column: 3 } } })).toContain("column");
    expect(messagesOf({ event: { name: "ide.open", context: { path: "a.ts" } } })).toContain("not as an event");
    // ide.open has no value, so it cannot stand in for text
    const asText = validateA2uiPayload([{ version: "1.0", createSurface: { surfaceId: "s", components: [
      { id: "root", component: "Text", text: { "@call": "ide.open", args: { path: "a.ts" } } },
    ] } }], none);
    expect(!asText.ok && asText.errors[0]!.message).toContain("has no value");
  });

  it("normalizes what the renderer opens and refuses anything that leaves the folder", () => {
    expect(ideOpenTarget("./src//a.ts", 3)).toEqual({ path: "src/a.ts", line: 3 });
    expect(ideOpenTarget("src\\b.ts", undefined)).toEqual({ path: "src/b.ts" });
    expect(ideOpenTarget("../x", 1)).toBeNull();
    expect(ideOpenTarget("/abs", 1)).toBeNull();
    expect(ideOpenTarget("~/x", 1)).toBeNull();
    expect(ideOpenTarget("a.ts", -1)).toBeNull();
    expect(ideOpenTarget(42, 1)).toBeNull();
    expect(ideOpenTarget("./", undefined)).toBeNull();
  });

  it("teaches dev cards only on IDE turns and leaves every other prompt as it was", () => {
    for (const tools of [true, false]) {
      expect(a2uiPrompt(tools, { ide: false })).toBe(a2uiPrompt(tools));
      expect(a2uiPrompt(tools)).not.toContain("ide.open");
      expect(a2uiPrompt(tools, { ide: true })).toBe(a2uiPrompt(tools) + A2UI_IDE_PROMPT);
    }
    expect(A2UI_IDE_PROMPT).toContain('"@call":"ide.open"');
    expect(A2UI_IDE_PROMPT).toContain("ChoicePicker");
  });
});

describe("A2UI surfaces in a conversation", () => {
  it("appends a card, folds updateDataModel / updateComponents into it, and refuses unknown or reused ids", () => {
    const store = memoryStore();
    const created = renderA2ui(store, "t1", checkIn());
    expect(created).toMatchObject({ ok: true, created: [{ surfaceId: "checkin", messageId: "m1" }] });
    expect(store.messages[0]).toMatchObject({ role: "bot", kind: "a2ui", a2ui: { surfaceId: "checkin" } });

    // incremental data: a path write, then a delete with null
    const updated = renderA2ui(store, "t1", [
      { version: "1.0", updateDataModel: { surfaceId: "checkin", path: "/form/energy", value: 8 } },
      { version: "1.0", updateDataModel: { surfaceId: "checkin", path: "/name", value: null } },
      { version: "1.0", updateComponents: { surfaceId: "checkin", components: [{ id: "submit_label", component: "Text", text: "Save" }] } },
    ]);
    expect(updated).toMatchObject({ ok: true, created: [], updated: [{ surfaceId: "checkin", messageId: "m1" }] });
    expect(store.messages).toHaveLength(1);
    expect(store.patches).toBe(1);
    expect(store.messages[0]!.a2ui!.dataModel).toEqual({ form: { mood: [], energy: 8, note: "" } });
    expect(store.messages[0]!.a2ui!.components.find((component) => component.id === "submit_label")!.text).toBe("Save");

    const unknown = renderA2ui(store, "t1", [{ version: "1.0", updateDataModel: { surfaceId: "nope", value: {} } }]);
    expect(!unknown.ok && unknown.errors[0]!.code).toBe("SURFACE_NOT_FOUND");
    const reused = renderA2ui(store, "t1", checkIn());
    expect(!reused.ok && reused.errors[0]!.code).toBe("SURFACE_EXISTS");

    // a fenced block reusing an id is moved to the next free one instead
    expect(renderA2ui(store, "t1", checkIn(), { renameTakenIds: true })).toMatchObject({ ok: true, created: [{ surfaceId: "checkin-2" }] });

    // deleteSurface withdraws the card; it can no longer be updated
    expect(renderA2ui(store, "t1", [{ version: "1.0", deleteSurface: { surfaceId: "checkin" } }]).ok).toBe(true);
    expect(store.messages[0]!.a2ui!.deleted).toBe(true);
    const late = checkA2ui(store, "t1", [{ version: "1.0", updateDataModel: { surfaceId: "checkin", value: {} } }]);
    expect(!late.ok && late.errors[0]!.code).toBe("SURFACE_NOT_FOUND");
  });

  it("lifts ```a2ui fences out of reply text and leaves other fences alone", () => {
    const reply = "Here is today's check-in.\n\n```a2ui\n" + JSON.stringify(checkIn()) + "\n```\n\n```ts\nconst x = 1;\n```";
    const extracted = extractA2uiFences(reply);
    expect(extracted.blocks).toHaveLength(1);
    expect(JSON.parse(extracted.blocks[0]!)).toEqual(checkIn());
    expect(extracted.text).toBe("Here is today's check-in.\n\n```ts\nconst x = 1;\n```");
    expect(extractA2uiFences("no cards here")).toEqual({ text: "no cards here", blocks: [] });
  });

  it("resolves only actions the card declares, once, into a user line carrying the protocol action", () => {
    const store = memoryStore();
    renderA2ui(store, "t1", checkIn());
    const card = store.messages[0]!;
    const parse = (body: unknown) => {
      const parsed = parseA2uiActionRequest(body);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.value;
    };
    const request = parse({
      messageId: card.id, surfaceId: "checkin", actionName: "log_checkin", sourceComponentId: "submit",
      context: { mood: ["great"] }, dataModel: { name: "Sam", form: { mood: ["great"], energy: 7, note: "ran 5k" } },
    });
    expect(resolveA2uiAction(card, { ...request, actionName: "delete_everything" }, { now: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(resolveA2uiAction(card, { ...request, surfaceId: "other" }, { now: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(resolveA2uiAction(undefined, request, { now: 1 })).toMatchObject({ ok: false, status: 404 });
    expect(parseA2uiActionRequest({ ...request, dataModel: "x" })).toMatchObject({ ok: false });

    const resolution = resolveA2uiAction(card, request, { now: Date.UTC(2026, 10, 26), mention: "Coach" });
    expect(resolution.ok).toBe(true);
    if (!resolution.ok) return;
    expect(resolution.resolved).toMatchObject({ actionName: "log_checkin", sourceComponentId: "submit", dataModel: { form: { energy: 7 } } });
    const split = splitA2uiActionText(resolution.text);
    expect(split.visible).toBe("@Coach Submitted “log_checkin” from the card.");
    expect(split.action).toEqual({
      version: "1.0",
      action: { name: "log_checkin", surfaceId: "checkin", sourceComponentId: "submit", timestamp: "2026-11-26T00:00:00.000Z", context: { mood: ["great"] } },
      dataModel: { name: "Sam", form: { mood: ["great"], energy: 7, note: "ran 5k" } },
    });

    const submitted = { ...card, a2ui: { ...card.a2ui!, resolvedAction: resolution.resolved } };
    expect(resolveA2uiAction(submitted, request, { now: 2 })).toMatchObject({ ok: false, status: 409 });
  });
});

describe("A2UI live text", () => {
  const stream = (chunks: string[]) => {
    const filter = new A2uiStreamFilter();
    return chunks.map((chunk) => filter.push(chunk)).join("") + filter.flush();
  };

  it("drops an ```a2ui fence from streamed text however the deltas split", () => {
    const reply = "Quick check-in:\n\n```a2ui\n" + JSON.stringify(checkIn()) + "\n```\nDone.";
    const expected = "Quick check-in:\n\nDone.";
    expect(stream([reply])).toBe(expected);
    expect(stream(reply.split(""))).toBe(expected);
    for (const size of [2, 3, 5, 7, 11]) {
      const chunks: string[] = [];
      for (let i = 0; i < reply.length; i += size) chunks.push(reply.slice(i, i + size));
      expect(stream(chunks)).toBe(expected);
    }
  });

  it("leaves other fences and backticks alone", () => {
    const reply = "Code:\n```ts\nconst a = `x`;\n```\n``inline``";
    expect(stream(reply.split(""))).toBe(reply);
    expect(stream(["```a2u"])).toBe("```a2u");
  });

  it("gives phones a fallback text for the card", () => {
    const store = memoryStore();
    renderA2ui(store, "t1", checkIn());
    expect(store.messages[0]!.text).toBe("Interactive card — Mood · Energy · Note · Log it. Open it in ASTER on your computer to answer.");
    renderA2ui(store, "t1", [{ version: "1.0", deleteSurface: { surfaceId: "checkin" } }]);
    expect(store.messages[0]!.text).toBe("Interactive card withdrawn.");
  });
});

// Against a real harness with the fake Claude engine: the reply's ```a2ui
// block becomes a card, the submit endpoint records it durably, and the
// person's values reach the bot as its next turn.
it("renders a fenced card, persists the submission, and dispatches it as the bot's next turn", async () => {
  const state = mkdtempSync(join(tmpdir(), "a2ui-e2e-"));
  const fixture = await launchVerificationServer({
    ...process.env,
    FAKE_CLAUDE_REPLY_STATE: join(state, "reply-index"),
    FAKE_CLAUDE_REPLIES: JSON.stringify([
      "Quick check-in:\n\n```a2ui\n" + JSON.stringify(checkIn()) + "\n```",
      "Logged: great mood, energy 7.",
      "Broken card:\n\n```a2ui\n[{\"version\":\"1.0\",\"createSurface\":{\"surfaceId\":\"bad\",\"components\":[{\"id\":\"root\",\"component\":\"Marquee\"}]}}]\n```",
    ]),
  });
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  const settle = async (botId: string, threadId: string) =>
    expect((await control(["wait", "--bot", botId, "--task", threadId, "--timeout", "30"])).status).toBe("settled");
  const messages = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=200`)).body.messages as WireMessage[];
  try {
    const catalog = await control(["models"]);
    const model = catalog.instances.find((item: any) => item.instanceId === "claude").models.options[0].id;
    const { body: { bot } } = await api("POST", "/api/bots", { name: "Coach", title: "Habits", modelSelection: { instanceId: "claude", model } });
    const threadId = bot.threadId as string;

    await control(["send", "--bot", bot.id, "--task", threadId, "--text", "Check me in"]);
    await settle(bot.id, threadId);
    let transcript = await messages(threadId);
    const card = transcript.find((message) => message.kind === "a2ui")!;
    expect(card.a2ui).toMatchObject({ surfaceId: "checkin", catalogId: A2UI_BASIC_CATALOG_ID, dataModel: { name: "Sam" } });
    const reply = transcript.find((message) => message.kind === "text" && message.role === "bot" && message.text?.startsWith("Quick check-in"))!;
    expect(reply.text).toBe("Quick check-in:");
    // the system prompt taught the bot the catalog
    expect((await import("node:fs")).readFileSync(fixture.fixtureDumpPath, "utf8")).toContain("A2UI v1.0 surface");

    const submit = (body: Record<string, unknown>) => api("POST", `/api/threads/${threadId}/a2ui-action`, {
      messageId: card.id, surfaceId: "checkin", actionName: "log_checkin", sourceComponentId: "submit",
      context: { mood: ["great"] }, dataModel: { name: "Sam", form: { mood: ["great"], energy: 7, note: "" } }, ...body,
    });
    expect((await submit({ actionName: "rm_rf" })).status).toBe(400);
    const accepted = await submit({});
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
    expect((await submit({})).status).toBe(409);
    await settle(bot.id, threadId);

    transcript = await messages(threadId);
    const resolvedCard = transcript.find((message) => message.id === card.id)!;
    expect(resolvedCard.a2ui!.resolvedAction).toMatchObject({ actionName: "log_checkin", dataModel: { form: { energy: 7 } } });
    const line = transcript.find((message) => message.role === "user" && message.text?.includes("```a2ui-action"))!;
    expect(splitA2uiActionText(line.text!).action!.action.name).toBe("log_checkin");
    expect(transcript.some((message) => message.text === "Logged: great mood, energy 7.")).toBe(true);
    // the engine received the exact submitted values as its prompt
    const dump = JSON.parse((await import("node:fs")).readFileSync(fixture.fixtureDumpPath, "utf8"));
    expect(JSON.stringify(dump.prompt)).toContain("log_checkin");
    expect(JSON.stringify(dump.prompt)).toContain("energy");

    // durable: messages.db holds the resolved card
    const db = new DatabaseSync(join(fixture.info.dataDir, "messages.db"), { readOnly: true });
    try {
      const row = db.prepare("SELECT kind, json FROM messages WHERE id = ?").get(card.id) as { kind: string; json: string };
      expect(row.kind).toBe("a2ui");
      expect(JSON.parse(row.json).a2ui.resolvedAction.actionName).toBe("log_checkin");
    } finally {
      db.close();
    }

    // an invalid block stays visible as JSON with a failed chip, never as a card
    await control(["send", "--bot", bot.id, "--task", threadId, "--text", "Another"]);
    await settle(bot.id, threadId);
    transcript = await messages(threadId);
    expect(transcript.filter((message) => message.kind === "a2ui")).toHaveLength(1);
    expect(transcript.some((message) => message.kind === "text" && message.text?.includes("```json") && message.text.includes("Marquee"))).toBe(true);
    expect(transcript.some((message) => message.kind === "activity" && message.tool?.name.startsWith("Interactive card not shown"))).toBe(true);
  } finally {
    await fixture.close();
    rmSync(state, { recursive: true, force: true });
  }
}, 180_000);
