import { describe, expect, it } from "vitest";
import { builderArgs, isReleaseBuild } from "./electron-builder.mjs";

describe("electron-builder wrapper", () => {
  it("builds ASTER Dev unless ASTER_RELEASE_BUILD=1", () => {
    expect(builderArgs(["--win", "--publish", "never"], {})).toEqual([
      "--win", "--publish", "never", "--config", "electron-builder.dev.mjs", "-c.directories.output=release-dev",
    ]);
    expect(builderArgs(["--mac", "-c.mac.identity=-"], { ASTER_RELEASE_BUILD: "1" })).toEqual(["--mac", "-c.mac.identity=-"]);
  });

  it("takes only the exact value 1 as a release", () => {
    expect(isReleaseBuild({ ASTER_RELEASE_BUILD: "1" })).toBe(true);
    for (const value of [undefined, "", "0", "true", "yes"]) expect(isReleaseBuild({ ASTER_RELEASE_BUILD: value })).toBe(false);
  });
});
