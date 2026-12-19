import { afterEach, describe, expect, it, vi } from "vitest";
import { recordEvents } from "../testing/events.ts";
import { GroqApiDriver, isGroqChatModel } from "./groq-api.ts";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const create = (config = {}) => GroqApiDriver.create({
  instanceId: "groq-test", displayName: "Groq", enabled: true,
  config: GroqApiDriver.decodeConfig(config), environment: { GROQ_API_KEY: "fixture-key" },
});

describe("Groq API provider", () => {
  it("rejects non-TLS remote endpoints and trims the URL", () => {
    expect(() => GroqApiDriver.decodeConfig({ url: "http://example.com/v1" })).toThrow("HTTPS");
    expect(GroqApiDriver.decodeConfig({}).url).toBe("https://api.groq.com/openai/v1");
    expect(GroqApiDriver.decodeConfig({ url: "http://127.0.0.1:1234/v1/" }).url).toBe("http://127.0.0.1:1234/v1");
  });

  it("does not contact Groq without a key", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const instance = await GroqApiDriver.create({ instanceId: "empty", displayName: "Groq", enabled: true,
      config: GroqApiDriver.defaultConfig(), environment: {} });
    expect(await instance.snapshot()).toMatchObject({ state: "unavailable", reason: expect.stringContaining("Groq API key") });
    expect(fetcher).not.toHaveBeenCalled();
    await instance.dispose();
  });

  it("lists active chat models only, with their context windows", async () => {
    for (const id of ["whisper-large-v3", "playai-tts", "canopylabs/orpheus-v1-english", "meta-llama/llama-guard-4-12b", "openai/gpt-oss-safeguard-20b"]) {
      expect(isGroqChatModel(id)).toBe(false);
    }
    const fetcher = vi.fn(async () => Response.json({ object: "list", data: [
      { id: "openai/gpt-oss-120b", active: true, context_window: 131072 },
      { id: "llama-3.1-8b-instant", active: true },
      { id: "retired-model", active: false },
      { id: "whisper-large-v3", active: true },
      { id: "llama-3.1-8b-instant" }, null,
    ] }));
    vi.stubGlobal("fetch", fetcher);
    const instance = await create();
    await instance.refreshModels?.();
    expect(instance.models).toEqual({ default: "openai/gpt-oss-120b", options: [
      { id: "llama-3.1-8b-instant", label: "llama-3.1-8b-instant" },
      { id: "openai/gpt-oss-120b", label: "openai/gpt-oss-120b", contextWindow: 131072 },
    ] });
    expect(fetcher.mock.calls[0]).toMatchObject(["https://api.groq.com/openai/v1/models", {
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
    expect(JSON.parse(String(request?.body))).toEqual({ model: "openai/gpt-oss-120b", stream: true,
      messages: [{ role: "user", content: "hello" }] });
    recorder.stop(); await instance.dispose();
  });
});
