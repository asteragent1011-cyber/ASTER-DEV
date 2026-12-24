import { describe, expect, it } from "vitest";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

describe("platform.speech", () => {
  it("starts native recognition only on macOS", () => {
    expect(createMacPlatform().speech.unsupportedReason()).toBeNull();
    expect(createWindowsPlatform().speech.unsupportedReason()).toBe("unsupported-platform");
    expect(createLinuxPlatform().speech.unsupportedReason()).toBe("unsupported-platform");
  });

  it("offers Parakeet only on Apple silicon, macOS 14+, with the helper built", () => {
    const { parakeetUnsupportedReason } = createMacPlatform().speech;
    const mac = { arch: "arm64", darwinRelease: "25.2.0", helperPresent: true };
    expect(parakeetUnsupportedReason(mac)).toBeNull();
    expect(parakeetUnsupportedReason({ ...mac, arch: "x64" })).toBe("needs-apple-silicon");
    expect(parakeetUnsupportedReason({ ...mac, darwinRelease: "22.6.0" })).toBe("needs-macos-14");
    expect(parakeetUnsupportedReason({ ...mac, darwinRelease: "23.0.0" })).toBeNull();
    expect(parakeetUnsupportedReason({ ...mac, helperPresent: false })).toBe("helper-missing");
  });

  it("never offers Parakeet on Windows or Linux, whatever the machine", () => {
    const machine = { arch: "arm64", darwinRelease: "25.2.0", helperPresent: true };
    expect(createWindowsPlatform().speech.parakeetUnsupportedReason(machine)).toBe("unsupported-platform");
    expect(createLinuxPlatform().speech.parakeetUnsupportedReason(machine)).toBe("unsupported-platform");
  });
});
