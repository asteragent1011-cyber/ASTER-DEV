import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

const codesign = (output) => vi.fn((_file, _args, _options, callback) => callback(null, "", output));

describe("platform.updater on macOS", () => {
  const mac = (output) => {
    const execFile = codesign(output);
    return { execFile, updater: createMacPlatform({ execFile, exePath: () => "/Applications/ASTER.app/Contents/MacOS/ASTER" }).updater };
  };

  it("updates in place only a Developer ID build, asking codesign about the whole bundle", async () => {
    const signed = mac("Authority=Developer ID Application: Example (TEAM123456)\n");
    expect(await signed.updater.canUpdateInPlace()).toBe(true);
    expect(signed.execFile).toHaveBeenCalledWith("codesign", ["-dv", "--verbose=2", "/Applications/ASTER.app"], expect.any(Object), expect.any(Function));
    expect(await mac("Signature=adhoc\n").updater.canUpdateInPlace()).toBe(false);
  });

  it("reads a codesign failure as unsigned", async () => {
    const execFile = (_file, _args, _options, callback) => callback(new Error("ENOENT"), undefined, undefined);
    const { updater } = createMacPlatform({ execFile, exePath: () => "/x/ASTER.app/Contents/MacOS/ASTER" });
    expect(await updater.canUpdateInPlace()).toBe(false);
  });

  it("stages on download, restarts to install and falls back to the dmg", () => {
    const { updater } = mac("");
    expect(updater).toMatchObject({ stagesOnDownload: true, fallsBackToDmg: true });
    expect(updater.installMode()).toEqual({ mode: "restart", packageType: null });
  });
});

describe("platform.updater on Windows", () => {
  it("updates in place, installs on click, and has no dmg", async () => {
    const { updater } = createWindowsPlatform();
    expect(await updater.canUpdateInPlace()).toBe(true);
    expect(updater).toMatchObject({ stagesOnDownload: false, fallsBackToDmg: false });
    expect(updater.installMode()).toEqual({ mode: "restart", packageType: null });
  });
});

describe("platform.updater on Linux", () => {
  const linux = ({ marker = null, appImage } = {}) =>
    createLinuxPlatform({
      resourcesPath: () => "/opt/ASTER/resources",
      env: () => (appImage ? { APPIMAGE: appImage } : {}),
      // linuxPackageType joins with the host's separator.
      readMarker: (file) => (file === join("/opt/ASTER/resources", "package-type") ? marker : null),
    }).updater;

  it("hands a system package's install to the person", () => {
    for (const type of ["deb", "rpm", "pacman"]) {
      expect(linux({ marker: `${type}\n` }).installMode()).toEqual({ mode: "handoff", packageType: type });
    }
  });

  it("lets an AppImage, or a build with no marker, replace itself", () => {
    expect(linux({ appImage: "/home/u/ASTER.AppImage" }).installMode()).toEqual({ mode: "restart", packageType: "AppImage" });
    expect(linux().installMode()).toEqual({ mode: "restart", packageType: null });
  });

  it("updates in place, installs on click, and has no dmg", async () => {
    const updater = linux();
    expect(await updater.canUpdateInPlace()).toBe(true);
    expect(updater).toMatchObject({ stagesOnDownload: false, fallsBackToDmg: false });
  });
});

it("a package marker never turns the Mac or Windows build into a hand-off", () => {
  for (const updater of [createMacPlatform().updater, createWindowsPlatform().updater]) {
    expect(updater.installMode().mode).toBe("restart");
  }
});
