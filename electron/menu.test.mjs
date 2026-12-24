import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { name: "aster" },
  Menu: { buildFromTemplate: (template) => template },
}));

import { buildApplicationMenu } from "./menu.mjs";
import { PLATFORM_FACTORIES } from "./platform/index.mjs";

const createPlatform = (id) => PLATFORM_FACTORIES[id]();

describe("buildApplicationMenu", () => {
  const environments = [{ id: "x", name: "X", origin: "http://localhost" }];
  // Which platforms have the app menu is platform.window.hasAppMenu
  // (platform/window.test.mjs); here, what the menu holds when it is there.
  const build = (platformId, overrides = {}) =>
    buildApplicationMenu({
      environments,
      activeId: "x",
      onSwitch: vi.fn(),
      onAddFromClipboard: vi.fn(),
      onForget: vi.fn(),
      hasAppMenu: createPlatform(platformId).window.hasAppMenu,
      ...overrides,
    });

  it("macOS app menu wires an explicit Preferences item to the settings callback", () => {
    const onOpenSettings = vi.fn();
    const template = build("darwin", { onOpenSettings });
    const item = template[0].submenu.find((entry) => entry.label === "Preferences…");
    expect(item).toBeDefined();
    expect(item.accelerator).toBe("CmdOrCtrl+,");
    expect(item.click).toBeTypeOf("function");
    item.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("macOS app menu names ASTER, not the internal app.name", () => {
    const template = build("darwin");
    expect(template[0].label).toBe("ASTER");
    const labels = template[0].submenu.map((entry) => entry.label).filter(Boolean);
    expect(labels).toEqual(expect.arrayContaining(["About ASTER", "Hide ASTER", "Quit ASTER"]));
    expect(JSON.stringify(template)).not.toMatch(/openmausbot/i);
  });

  it.each(["linux", "win32"])("does not add an app menu on %s", (platform) => {
    const template = build(platform);
    expect(template[0].role).toBe("fileMenu");
    for (const item of template) {
      expect(item.label).not.toBe("ASTER");
    }
  });
});
