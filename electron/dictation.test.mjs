import { describe, expect, it, vi } from "vitest";
import { join } from "node:path";

vi.mock("electron", () => ({ app: { isPackaged: false, getPath: () => "/tmp/aster-dictation-test" } }));
const { normalizeDictationSettings, parakeetModelDir, PARAKEET_MODEL_FILES } = await import("./dictation.mjs");

// Which machines can run Parakeet is platform.speech (platform/speech.test.mjs).
describe("dictation engine choice", () => {
  it("reads settings defensively: Apple Speech and clean-up on unless chosen otherwise", () => {
    expect(normalizeDictationSettings(undefined)).toEqual({ engine: "apple", cleanup: true });
    expect(normalizeDictationSettings({ engine: "whisper", cleanup: "yes" })).toEqual({ engine: "apple", cleanup: true });
    expect(normalizeDictationSettings({ engine: "parakeet", cleanup: false })).toEqual({ engine: "parakeet", cleanup: false });
  });

  it("keeps the model in the app's data folder under FluidAudio's repo name", () => {
    expect(parakeetModelDir("/data")).toBe(join("/data", "speech-models", "parakeet-tdt-0.6b-v2"));
    expect(PARAKEET_MODEL_FILES).toContain("Encoder.mlmodelc");
  });
});
