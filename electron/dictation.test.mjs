import { describe, expect, it, vi } from "vitest";
import { join } from "node:path";

vi.mock("electron", () => ({ app: { isPackaged: false, getPath: () => "/tmp/aster-dictation-test" } }));
const { normalizeDictationSettings, parakeetModelDir, parakeetUnsupportedReason, PARAKEET_MODEL_FILES } = await import("./dictation.mjs");

describe("dictation engine choice", () => {
  it("offers Parakeet only on Apple silicon, macOS 14+, with the helper built", () => {
    const mac = { platform: "darwin", arch: "arm64", darwinRelease: "25.2.0", helperPresent: true };
    expect(parakeetUnsupportedReason(mac)).toBeNull();
    expect(parakeetUnsupportedReason({ ...mac, arch: "x64" })).toBe("needs-apple-silicon");
    expect(parakeetUnsupportedReason({ ...mac, darwinRelease: "22.6.0" })).toBe("needs-macos-14");
    expect(parakeetUnsupportedReason({ ...mac, darwinRelease: "23.0.0" })).toBeNull();
    expect(parakeetUnsupportedReason({ ...mac, helperPresent: false })).toBe("helper-missing");
    expect(parakeetUnsupportedReason({ ...mac, platform: "win32" })).toBe("unsupported-platform");
  });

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
