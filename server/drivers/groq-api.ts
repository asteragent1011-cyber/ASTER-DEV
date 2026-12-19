import { z } from "zod";
import type { ModelCatalog, ProviderDriver } from "../contracts.ts";
import { createOpenAIChatRuntime } from "./openai-chat.ts";

// Groq's OpenAI-compatible API, with a key from console.groq.com.
const DEFAULT_URL = "https://api.groq.com/openai/v1";
const DEFAULT_MODELS: ModelCatalog = {
  default: "openai/gpt-oss-120b",
  options: [
    { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B" },
    { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B" },
    { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B Instant" },
  ],
};
const configSchema = z.object({
  url: z.string().trim().url().default(DEFAULT_URL),
  model: z.string().trim().min(1).optional(),
  tools: z.boolean().optional(),
});
type GroqApiConfig = z.output<typeof configSchema>;

function decodeConfig(raw: unknown): GroqApiConfig {
  const config = configSchema.parse(raw ?? {});
  config.url = config.url.replace(/\/+$/, "");
  const url = new URL(config.url);
  if (url.protocol !== "https:" && !(url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Groq requires HTTPS, except for a local test endpoint.");
  }
  return config;
}

const modelCard = z.object({
  id: z.string().min(1),
  active: z.boolean().optional(),
  context_window: z.number().int().positive().optional(),
});

/** Only chat models: Groq also serves speech-to-text, text-to-speech and
 * safety classifiers that chat completions cannot use. */
export function isGroqChatModel(id: string): boolean {
  return !/(whisper|tts|orpheus|playai|guard|safeguard|distil)/i.test(id);
}

export const GroqApiDriver: ProviderDriver<GroqApiConfig> = {
  driverKind: "groq-api",
  metadata: { displayName: "Groq (API)", supportsMultipleInstances: true, access: "api" },
  models: DEFAULT_MODELS,
  install: {
    docsUrl: "https://console.groq.com/keys",
    settings: "connections",
    signInCommand: "Save a Groq API key in Settings → Connections, or set GROQ_API_KEY on the server.",
  },
  decodeConfig,
  defaultConfig: () => decodeConfig({}),
  async create(input) {
    const { config } = input;
    const apiKey = (input.environment.GROQ_API_KEY ?? process.env.GROQ_API_KEY ?? "").trim();
    const withConfiguredModel = (options: ModelCatalog["options"]): ModelCatalog => {
      const preferred = config.model ?? DEFAULT_MODELS.default;
      if (config.model && !options.some((option) => option.id === config.model)) {
        options = [{ id: config.model, label: config.model }, ...options];
      }
      return { default: options.some((option) => option.id === preferred) ? preferred : options[0].id, options };
    };
    let catalog = withConfiguredModel(DEFAULT_MODELS.options);
    const refreshModels = async () => {
      if (!apiKey) return;
      try {
        const response = await fetch(`${config.url}/models`, {
          headers: { authorization: `Bearer ${apiKey}` },
          redirect: "error",
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) return;
        const json: unknown = await response.json();
        const rows = z.object({ data: z.array(z.unknown()) }).parse(json).data;
        const options: ModelCatalog["options"] = [];
        const seen = new Set<string>();
        for (const row of rows) {
          const parsed = modelCard.safeParse(row);
          if (!parsed.success || parsed.data.active === false) continue;
          const { id, context_window: contextWindow } = parsed.data;
          if (!isGroqChatModel(id) || seen.has(id)) continue;
          seen.add(id);
          options.push({ id, label: id, ...(contextWindow ? { contextWindow } : {}) });
        }
        if (options.length) catalog = withConfiguredModel(options.sort((a, b) => a.id.localeCompare(b.id)));
      } catch {
        // A failed refresh keeps the last usable catalog, including custom models.
      }
    };
    if (apiKey) void refreshModels();
    return createOpenAIChatRuntime({
      input, driverKind: "groq-api", apiKey, apiUrl: config.url,
      tools: config.tools, models: () => catalog, refreshModels,
      requestBody: (model, messages, stream) => ({ model, messages, stream }),
      httpErrorLabel: "Groq",
      missingKeyError: "Save a Groq API key in Settings → Connections, or set GROQ_API_KEY.",
      unavailableReason: "No Groq API key — open Settings → Connections.",
      timeoutMs: 180_000, billing: "metered", includeUsageInCompleted: true,
      nativeLog: {
        source: "groq.chat.completions",
        outgoing: (_turn, messages, model) => ({ model, messageCount: messages.length }),
        incoming: ({ text, usage }) => ({ textLength: text.length, usage }),
      },
    });
  },
};
