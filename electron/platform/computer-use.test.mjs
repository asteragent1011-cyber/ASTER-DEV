import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

const mac = createMacPlatform();
const win = createWindowsPlatform();
const linux = createLinuxPlatform();

describe("platform.computerUse", () => {
  it("runs an embedded host on macOS and Windows, the supervised X11 runtime on Linux", () => {
    expect([mac, win, linux].map((module) => module.computerUse.runtime)).toEqual(["embedded", "embedded", "linux-supervised"]);
  });

  it("names each platform's driver and SDK library", () => {
    expect(mac.computerUse).toMatchObject({ driverExecutable: "cua-driver", sdkLibrary: "libcua_driver_sdk.dylib" });
    expect(win.computerUse).toMatchObject({ driverExecutable: "cua-driver.exe", sdkLibrary: "cua_driver_sdk.dll" });
    expect(linux.computerUse.driverExecutable).toBe("cua-driver");
  });

  it("finds CuaDriver.app on a Mac without asking for the app or home folder", () => {
    const home = vi.fn();
    const appPath = vi.fn();
    expect(mac.computerUse.driverCandidates({ home, appPath })).toEqual(["/Applications/CuaDriver.app/Contents/MacOS/cua-driver"]);
    expect(home).not.toHaveBeenCalled();
    expect(appPath).not.toHaveBeenCalled();
  });

  it("looks for the staged build first on Windows, then cua-driver's own installs", () => {
    expect(win.computerUse.driverCandidates({ home: () => "/home", appPath: () => "/app" })).toEqual([
      join("/app", "dist-native", "cua-win32-x64", "cua-driver.exe"),
      join("/home", ".cua-driver", "packages", "current", "cua-driver.exe"),
      join("/home", "AppData", "Local", "Programs", "CuaDriver", "cua-driver.exe"),
    ]);
    expect(linux.computerUse.driverCandidates({ home: () => "/home", appPath: () => "/app" })).toEqual([]);
  });

  it("keeps Windows on its own windowless embedded driver, never a shared daemon", () => {
    expect(win.computerUse).toMatchObject({ alwaysEmbedded: true, adoptsStandaloneDaemon: false, requestsPermissions: false });
    expect(win.computerUse.backgroundDriver()).toBe("cua-driver-background.exe");
  });

  it("lets a Mac adopt CuaDriver.app's daemon and ask for its own permissions", () => {
    expect(mac.computerUse).toMatchObject({ alwaysEmbedded: false, adoptsStandaloneDaemon: true, requestsPermissions: true });
    expect(mac.computerUse.backgroundDriver()).toBeNull();
    expect(linux.computerUse.backgroundDriver()).toBeNull();
  });
});

describe("platform.screen", () => {
  it("handles getDisplayMedia on macOS and Linux, serving frames only on macOS", () => {
    expect([mac, win, linux].map((module) => module.screen.handlesDisplayMedia)).toEqual([true, false, true]);
    expect([mac, win, linux].map((module) => module.screen.servesFrames)).toEqual([true, false, false]);
  });

  it("captures as darwin on a Mac and as the session on Linux", () => {
    expect(mac.screen.captureHost("unknown")).toBe("darwin");
    expect(linux.screen.captureHost("x11")).toBe("x11");
    expect(linux.screen.captureHost("wayland")).toBe("wayland");
  });

  it("picks the primary display only for Linux X11", () => {
    expect(linux.screen.usesPrimaryDisplay("x11")).toBe(true);
    expect(linux.screen.usesPrimaryDisplay("wayland")).toBe(false);
    expect(mac.screen.usesPrimaryDisplay("darwin")).toBe(false);
    expect(win.screen.usesPrimaryDisplay("x11")).toBe(false);
  });
});

it("offers a relaunch for new permission grants only on macOS", () => {
  expect([mac, win, linux].map((module) => module.computerUse.relaunchesForPermissions)).toEqual([true, false, false]);
});
