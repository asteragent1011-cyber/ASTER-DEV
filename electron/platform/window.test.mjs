import { describe, expect, it, vi } from "vitest";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

const mac = createMacPlatform().window;
const win = createWindowsPlatform().window;
const linux = createLinuxPlatform().window;

describe("platform.window.chromeOptions", () => {
  it("puts the macOS traffic lights inside the app's title bar and keeps the menu bar", () => {
    expect(mac.chromeOptions()).toEqual({ autoHideMenuBar: false, titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 16 } });
  });

  it("hides the whole Windows title bar so the renderer draws the caption buttons", () => {
    expect(win.chromeOptions()).toEqual({ autoHideMenuBar: true, titleBarStyle: "hidden" });
  });

  it("keeps the native Linux frame", () => {
    expect(linux.chromeOptions()).toEqual({ autoHideMenuBar: true });
  });
});

describe("platform.window.showUnread", () => {
  it("sets the Dock and launcher badge on macOS and Linux", () => {
    for (const module of [mac, linux]) {
      const app = { setBadgeCount: vi.fn() };
      module.showUnread({ app, count: 3 });
      expect(app.setBadgeCount).toHaveBeenCalledWith(3);
    }
  });

  it("shows a taskbar overlay with words on Windows, and clears it at zero", () => {
    const icon = { isEmpty: () => false };
    const window = { isDestroyed: () => false, setOverlayIcon: vi.fn() };
    win.showUnread({ window, count: 2, overlayIcon: () => icon });
    win.showUnread({ window, count: 1, overlayIcon: () => icon });
    win.showUnread({ window, count: 0, overlayIcon: () => icon });
    expect(window.setOverlayIcon.mock.calls).toEqual([
      [icon, "2 unread conversations"],
      [icon, "1 unread conversation"],
      [null, "No unread conversations"],
    ]);
  });

  it("leaves a closed Windows window alone and never loads the icon for it", () => {
    const overlayIcon = vi.fn();
    win.showUnread({ window: { isDestroyed: () => true }, count: 2, overlayIcon });
    win.showUnread({ window: null, count: 2, overlayIcon });
    expect(overlayIcon).not.toHaveBeenCalled();
  });
});

describe("platform.window lifecycle", () => {
  it("prepares Linux before ready: software rendering and the desktop entry", () => {
    const app = { disableHardwareAcceleration: vi.fn(), setDesktopName: vi.fn() };
    linux.prepareApp(app);
    expect(app.disableHardwareAcceleration).toHaveBeenCalled();
    expect(app.setDesktopName).toHaveBeenCalledWith("com.aster.app.desktop");
    for (const module of [mac, win]) expect(module.prepareApp(app)).toBeUndefined();
    expect(app.setDesktopName).toHaveBeenCalledTimes(1);
  });

  it("sets the Dock icon only on macOS", () => {
    const app = { dock: { setIcon: vi.fn() } };
    for (const module of [mac, win, linux]) module.setDockIcon(app, "/icon.png");
    expect(app.dock.setIcon).toHaveBeenCalledTimes(1);
    expect(app.dock.setIcon).toHaveBeenCalledWith("/icon.png");
  });

  it("keeps a Mac app alive with no window, and has a tray only on Windows", () => {
    expect([mac, win, linux].map((module) => module.quitsWithLastWindow)).toEqual([false, true, true]);
    expect([mac, win, linux].map((module) => module.hasTray)).toEqual([false, true, false]);
    expect([mac, win, linux].map((module) => module.hasAppMenu)).toEqual([true, false, false]);
    expect([mac, win, linux].map((module) => module.waitsForSkinSync)).toEqual([false, true, false]);
  });
});
