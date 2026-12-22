import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UpdaterState } from "@/lib/updater";

const fixture = vi.hoisted(() => ({ state: { status: "idle" } as UpdaterState }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => fixture.state }));
vi.mock("../lib/brand", () => ({ brand: () => ({ name: "ASTER" }) }));
const store = vi.hoisted(() => ({ bots: [] as Array<{ busy?: boolean }> }));
vi.mock("@/state/store", () => ({ useStore: () => ({ state: { bots: store.bots } }) }));
import { checkAcknowledgement, restartWaitsFor, UpdateBanner } from "./UpdateBanner";

afterEach(() => vi.unstubAllGlobals());
function render(state: UpdaterState) {
  fixture.state = state;
  vi.stubGlobal("window", { ogb: { updater: {} } });
  return renderToStaticMarkup(createElement(UpdateBanner));
}

describe("UpdateBanner", () => {
  it("cannot restart or retry while macOS is preparing the downloaded bytes", () => {
    const html = render({ status: "preparing", version: "0.2.0", percent: 100 });
    expect(html).toContain("Preparing update…");
    expect(html).toContain("macOS is preparing the update.");
    expect(html).toContain("disabled=\"\"");
    expect(html).not.toContain("Restart to update");
    expect(html).not.toContain("Try again");
    expect(html).not.toContain("Dismiss");
  });

  it("offers restart only after native preparation is complete", () => {
    const html = render({ status: "downloaded", version: "0.2.0" });
    expect(html).toContain("0.2.0 is ready");
    expect(html).toContain("Restart to update");
  });

  it("keeps restart busy and displays the recovery instruction", () => {
    const html = render({ status: "installing", message: "Restart is taking longer than expected. Quit the app completely." });
    expect(html).toContain("Quit the app completely.");
    expect(html).toContain("disabled=\"\"");
    expect(html).not.toContain("Try again");
  });

  it("shows a preparation failure with a recovery action", () => {
    const html = render({ status: "error", message: "Native staging failed" });
    expect(html).toContain("Update failed");
    expect(html).toContain("Native staging failed");
    expect(html).toContain("Try again");
  });

  it.each(["ETIMEDOUT while staging", "native error ".repeat(30)])("preserves restart recovery for a nonretryable error: %s", (message) => {
    const html = render({ status: "error", retryable: false, message });
    expect(html).toContain("Quit and reopen ASTER before trying the update again.");
    expect(html).not.toContain("Try again");
    expect(html).toContain("Dismiss");
  });

  it("preserves system package hand-off without promising restart", () => {
    const html = render({ status: "downloaded", version: "0.2.0", installMode: "handoff" });
    expect(html).toContain("Copy the install command and open a terminal.");
    expect(html).not.toContain("Restart to update");
  });

  it("shows the failure cause as well as the required restart without offering a retry", () => {
    const html = render({ status: "error", retryable: false,
      message: "Not enough disk space to prepare the update. Free some space, then try again. Quit and reopen ASTER before trying the update again.",
    });
    expect(html).toContain("Free some space");
    expect(html).toContain("Quit and reopen ASTER");
    expect(html).not.toContain("Try again</button>");
  });

  it("shows a check the user asked for, then says up to date", () => {
    const now = Date.now();
    expect(render({ status: "checking", manualCheckAt: now })).toContain("Checking GitHub…");
    expect(render({ status: "checking" })).toBe("");
    expect(render({ status: "idle", checkedAt: now })).toContain("ASTER is up to date");
    expect(checkAcknowledgement({ status: "idle", checkedAt: now - 10_000 }, now)).toBeNull();
  });

  it("offers the release dmg, then opening it", () => {
    const available = render({ status: "available", version: "0.1.93", installMode: "dmg" });
    expect(available).toContain("ASTER 0.1.93 is available");
    expect(available).toContain("Download .dmg");
    const downloaded = render({ status: "downloaded", version: "0.1.93", installMode: "dmg", dmgPath: "/x.dmg" });
    expect(downloaded).toContain("0.1.93 downloaded");
    expect(downloaded).toContain("Drag ASTER to Applications");
    expect(downloaded).toContain("Open .dmg");
    expect(downloaded).not.toContain("Restart to update");
  });

  it("walks a build from the local clone step by step", () => {
    const available = render({ status: "available", version: "8e69479d", installMode: "source", message: "feat: tutorial" });
    expect(available).toContain("New changes on GitHub");
    expect(available).toContain("Build update");
    const building = render({ status: "building", step: "pull", installMode: "source", message: "Pulling from GitHub…" });
    expect(building).toContain("Pulling from GitHub…");
    expect(building).not.toContain("Dismiss");
    const ready = render({ status: "downloaded", installMode: "source", message: "Ready to restart" });
    expect(ready).toContain("Update ready");
    expect(ready).toContain("Restart to update");
  });

  it("holds the restart while a bot is still replying", () => {
    expect(restartWaitsFor([{ busy: true }, { busy: false }, {}])).toBe(1);
    store.bots = [{ busy: true }, { busy: true }];
    const html = render({ status: "downloaded", installMode: "source" });
    expect(html).toContain("Restart waits for 2 replies to finish.");
    expect(html).toMatch(/disabled=""[^>]*>.*Restart to update/s);
    store.bots = [];
  });
});
