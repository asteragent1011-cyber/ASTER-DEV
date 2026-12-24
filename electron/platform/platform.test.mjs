import { describe, expect, it } from "vitest";
import { PLATFORM_FACTORIES, platform, selectPlatform } from "./index.mjs";

// The shape of a module: every member's name and kind, recursively. Values may
// differ between platforms; names and kinds may not.
function shape(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value !== "object") return typeof value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, shape(value[key])]),
  );
}

const modules = Object.fromEntries(Object.entries(PLATFORM_FACTORIES).map(([id, create]) => [id, create()]));

describe("platform modules", () => {
  it("covers macOS, Windows and Linux", () => {
    expect(Object.keys(modules).sort()).toEqual(["darwin", "linux", "win32"]);
  });

  it("all export the same members, of the same kinds", () => {
    const [first, ...rest] = Object.values(modules);
    for (const module of rest) expect(shape(module)).toEqual(shape(first));
  });

  it("each names the platform it is for", () => {
    for (const [id, module] of Object.entries(modules)) {
      expect(module.id).toBe(id);
      expect(module.name).toMatch(/\S/);
    }
  });

  it("picks the module for this OS once, frozen all the way down", () => {
    expect(platform.id).toBe(PLATFORM_FACTORIES[process.platform] ? process.platform : "linux");
    const frozen = (value) =>
      !value || typeof value !== "object" || (Object.isFrozen(value) && Object.values(value).every(frozen));
    for (const id of Object.keys(modules)) expect(frozen(selectPlatform(id))).toBe(true);
  });

  it("names itself to the companion account service", () => {
    expect(Object.values(modules).map((module) => module.companionPlatform)).toEqual(["darwin", "windows", "linux"]);
  });

  it("gives any other Unix the Linux module", () => {
    expect(selectPlatform("freebsd").id).toBe("linux");
  });
});
