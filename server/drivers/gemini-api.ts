import { z } from "zod";
import type { ModelCatalog, ProviderDriver } from "../contracts.ts";
import { createOpenAIChatRuntime } from "./openai-chat.ts";

// Gemini through Google's OpenAI-compatible endpoint, with an API key from
// Google AI Studio. The Gemini CLI engine (acp/gemini.ts) is separate and
// reads the same key as GEMINI_API_KEY.
const DEFAULT_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
const DEFAULT_MODELS: ModelCatalog = {
  default: "gemini-flash-latest",
  options: [
    { id: "gemini-flash-latest", label: "Gemini Flash (latest)" },
    { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
  ],
};
const configSchema = z.object({
  url: z.string().trim().url().default(DEFAULT_URL),
  model: z.string().trim().min(1).optional(),
  tools: z.boolean().optional(),
});
type GeminiApiConfig = z.output<typeof configSchema>;

function decodeConfig(raw: unknown): GeminiApiConfig {
  const config = configSchema.parse(raw ?? {});
  config.url = config.url.replace(/\/+$/, "");
  const url = new URL(config.url);
  if (url.protocol !== "https:" && !(url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
    throw new Error("Gemini requires HTTPS, except for a local test endpoint.");
  }
  return config;
}

const modelCard = z.object({
  id: z.string().min(1),
  display_name: z.string().nullable().optional(),
});

/** Google lists models as "models/<id>"; chat takes the bare id. */
export function geminiModelId(id: string): string {
  return id.replace(/^models\//, "");
}

/** Only chat models: the list also carries embedding, image, speech and
 * live-audio models that chat completions refuse. */
export function isGeminiChatModel(id: string): boolean {
  return id.startsWith("gemini-") && !/(embedding|image|tts|live|audio|robotics)/.test(id);
}

export const GeminiApiDriver: ProviderDriver<GeminiApiConfig> = {
  driverKind: "gemini-api",
  metadata: { displayName: "Gemini (API)", supportsMultipleInstances: true, access: "api" },
  models: DEFAULT_MODELS,
  install: {
    docsUrl: "https://aistudio.google.com/apikey",
    settings: "connections",
    signInCommand: "Save a Gemini API key in Settings → Connections, or set GEMINI_API_KEY on the server.",
  },
  decodeConfig,
  defaultConfig: () => decodeConfig({}),
  async create(input) {
    const { config } = input;
    const apiKey = (input.environment.GEMINI_API_KEY ?? process.env.GEMINI_API_KEY ?? "").trim();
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
          if (!parsed.success) continue;
          const id = geminiModelId(parsed.data.id);
          if (!isGeminiChatModel(id) || seen.has(id)) continue;
          seen.add(id);
          options.push({ id, label: parsed.data.display_name?.trim() || id });
        }
        if (options.length) catalog = withConfiguredModel(options);
      } catch {
        // A failed refresh keeps the last usable catalog, including custom models.
      }
    };
    if (apiKey) void refreshModels();
    return createOpenAIChatRuntime({
      input, driverKind: "gemini-api", apiKey, apiUrl: config.url,
      tools: config.tools, models: () => catalog, refreshModels,
      requestBody: (model, messages, stream) => ({ model, messages, stream }),
      httpErrorLabel: "Gemini",
      missingKeyError: "Save a Gemini API key in Settings → Connections, or set GEMINI_API_KEY.",
      unavailableReason: "No Gemini API key — open Settings → Connections.",
      timeoutMs: 180_000, billing: "metered", includeUsageInCompleted: true,
      nativeLog: {
        source: "gemini.chat.completions",
        outgoing: (_turn, messages, model) => ({ model, messageCount: messages.length }),
        incoming: ({ text, usage }) => ({ textLength: text.length, usage }),
      },
    });
  },
};
