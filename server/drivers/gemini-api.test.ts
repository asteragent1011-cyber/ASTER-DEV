import { afterEach, describe, expect, it, vi } from "vitest";
import { recordEvents } from "../testing/events.ts";
import { GeminiApiDriver, geminiModelId, isGeminiChatModel } from "./gemini-api.ts";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const create = (config = {}) => GeminiApiDriver.create({
  instanceId: "gemini-test", displayName: "Gemini", enabled: true,
  config: GeminiApiDriver.decodeConfig(config), environment: { GEMINI_API_KEY: "fixture-key" },
});

describe("Gemini API provider", () => {
  it("rejects non-TLS remote endpoints and trims the URL", () => {
    expect(() => GeminiApiDriver.decodeConfig({ url: "http://example.com/v1" })).toThrow("HTTPS");
    expect(GeminiApiDriver.decodeConfig({}).url).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(GeminiApiDriver.decodeConfig({ url: "http://127.0.0.1:1234/v1/" }).url).toBe("http://127.0.0.1:1234/v1");
  });

  it("does not contact Google without a key", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const instance = await GeminiApiDriver.create({ instanceId: "empty", displayName: "Gemini", enabled: true,
      config: GeminiApiDriver.defaultConfig(), environment: {} });
    expect(await instance.snapshot()).toMatchObject({ state: "unavailable", reason: expect.stringContaining("Gemini API key") });
    expect(fetcher).not.toHaveBeenCalled();
    await instance.dispose();
  });

  it("lists chat models without the models/ prefix and skips non-chat ones", async () => {
    expect(geminiModelId("models/gemini-2.5-pro")).toBe("gemini-2.5-pro");
    for (const id of ["gemini-embedding-001", "gemini-2.5-flash-image", "gemini-2.5-flash-preview-tts", "gemini-live-2.5-flash", "gemma-3-27b-it"]) {
      expect(isGeminiChatModel(id)).toBe(false);
    }
    const fetcher = vi.fn(async () => Response.json({ object: "list", data: [
      { id: "models/gemini-flash-latest", display_name: "Gemini Flash Latest" },
      { id: "models/gemini-2.5-pro" },
      { id: "models/gemini-embedding-001" },
      { id: "models/gemini-2.5-pro" }, null,
    ] }));
    vi.stubGlobal("fetch", fetcher);
    const instance = await create();
    await instance.refreshModels?.();
    expect(instance.models).toEqual({ default: "gemini-flash-latest", options: [
      { id: "gemini-flash-latest", label: "Gemini Flash Latest" },
      { id: "gemini-2.5-pro", label: "gemini-2.5-pro" },
    ] });
    expect(fetcher.mock.calls[0]).toMatchObject(["https://generativelanguage.googleapis.com/v1beta/openai/models", {
      headers: { authorization: "Bearer fixture-key" }, redirect: "error",
    }]);
    await instance.dispose();
  });

  it("streams a reply with usage", async () => {
    let request: RequestInit | undefined;
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      if (String(url).endsWith("/models")) return Response.json({ data: [] });
      request = init;
      return new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":" there"},"finish_reason":"stop"}],"usage":{"prompt_tokens":9,"completion_tokens":2}}\n\ndata: [DONE]\n\n',
      { headers: { "content-type": "text/event-stream" } });
    }));
    const instance = await create({ tools: false });
    const recorder = recordEvents(instance.adapter);
    await instance.adapter.sendTurn({ threadId: "chat", text: "hello" });
    expect(await recorder.until((event) => event.type === "turn.completed")).toMatchObject({ ok: true, usage: { input: 9, output: 2 } });
    expect(JSON.parse(String(request?.body))).toEqual({ model: "gemini-flash-latest", stream: true,
      messages: [{ role: "user", content: "hello" }] });
    expect((request?.headers as Record<string, string>)?.authorization ?? JSON.stringify(request?.headers)).toContain("fixture-key");
    recorder.stop(); await instance.dispose();
  });
});
