import { afterEach, expect, it, vi } from "vitest";
import localOriginModule from "./local-origin.cjs";

// The updater channels answer only the local UI (electron/local-origin.cjs).
localOriginModule.setLocalOrigin("http://127.0.0.1:8799");
const localEvent = { senderFrame: { url: "http://127.0.0.1:8799/" } };

const { updater, handlers, signing } = vi.hoisted(() => ({
  updater: { on: vi.fn(), downloadUpdate: vi.fn() },
  handlers: new Map(),
  // what `codesign -dv` reports for the running bundle
  signing: { stderr: "Authority=Developer ID Application: Example (TEAM123456)\n" },
}));

vi.mock("electron", () => ({
  app: {
    isPackaged: true,
    getPath: (name) => (name === "exe" ? "/Applications/ASTER.app/Contents/MacOS/ASTER" : "/unused-updater-test-log"),
    getVersion: () => "0.1.92",
    getAppPath: () => "/unused-app-path",
  },
  clipboard: { writeText: vi.fn() },
  ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
  shell: { openPath: vi.fn(async () => "") },
}));
// The Mac module on any OS, with codesign answering from `signing`.
vi.mock("./platform/index.mjs", async () => {
  const { createMacPlatform } = await import("./platform/mac.mjs");
  return {
    platform: createMacPlatform({
      exePath: () => "/Applications/ASTER.app/Contents/MacOS/ASTER",
      execFile: (_file, _args, _options, callback) => callback(null, "", signing.stderr),
    }),
  };
});
vi.mock("node:module", () => ({
  createRequire: () => () => ({ autoUpdater: updater }),
}));

// Everything the dmg path would do for real: ask GitHub, write to Downloads.
const { latest, download } = vi.hoisted(() => ({ latest: vi.fn(), download: vi.fn(async () => {}) }));
vi.mock("./update-fallback.mjs", async (original) => ({
  ...(await original()),
  latestRelease: latest,
  downloadToFile: download,
}));

const { shell } = await import("electron");
const { attachUpdaterWindow, registerUpdaterIpc, startUpdater } = await import("./updater.mjs");

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("sends updater progress to a reopened window without restarting the updater", async () => {
  vi.useFakeTimers();
  const first = { webContents: { send: vi.fn() } };
  const reopened = { webContents: { send: vi.fn() } };
  attachUpdaterWindow(first);
  registerUpdaterIpc();
  await startUpdater();
  const listenerCount = updater.on.mock.calls.length;
  const timerCount = vi.getTimerCount();

  first.webContents.send.mockImplementation(() => { throw new Error("window destroyed"); });
  first.webContents.send.mockClear();
  attachUpdaterWindow(reopened);
  const emit = (name, payload) => {
    for (const [event, listener] of updater.on.mock.calls) {
      if (event === name) listener(payload);
    }
  };
  updater.downloadUpdate.mockImplementation(async () => {
    emit("download-progress", { percent: 50 });
    emit("update-downloaded", { version: "2.0.0" });
    return ["/unused-staged-update.zip"];
  });

  await handlers.get("update:download")(localEvent);

  expect(first.webContents.send).not.toHaveBeenCalled();
  expect(reopened.webContents.send.mock.calls.map(([, state]) => state.status))
    // The Mac module (above) stages natively, so "preparing" comes between.
    .toEqual(["downloading", "downloading", "preparing", "downloaded"]);
  expect(handlers.get("update:get-state")(localEvent)).toMatchObject({ status: "downloaded", version: "2.0.0" });
  expect(updater.on.mock.calls).toHaveLength(listenerCount);
  expect(vi.getTimerCount()).toBe(timerCount);
});

const release = (version) => ({
  version,
  assets: [{ name: `ASTER-${version}-${process.arch === "arm64" ? "arm64" : "x64"}.dmg`, url: "https://example.invalid/aster.dmg", size: 1 }],
});

it("offers an ad-hoc build the release dmg and opens it, without Squirrel", async () => {
  vi.useFakeTimers();
  signing.stderr = "Signature=adhoc\n";
  latest.mockResolvedValue(release("0.1.93"));
  updater.on.mockClear();
  updater.downloadUpdate.mockClear();
  await startUpdater();

  await handlers.get("update:check")(localEvent);
  expect(handlers.get("update:get-state")(localEvent)).toMatchObject({ status: "available", version: "0.1.93", installMode: "dmg" });
  await handlers.get("update:download")(localEvent);

  expect(download).toHaveBeenCalledWith(expect.objectContaining({ url: "https://example.invalid/aster.dmg" }));
  expect(shell.openPath).toHaveBeenCalledWith(expect.stringMatching(/ASTER-0\.1\.93-.+\.dmg$/));
  expect(updater.on).not.toHaveBeenCalled();
  expect(updater.downloadUpdate).not.toHaveBeenCalled();
});

it("falls back to the dmg when Squirrel rejects a signed build's update", async () => {
  vi.useFakeTimers();
  signing.stderr = "Authority=Developer ID Application: Example (TEAM123456)\n";
  latest.mockResolvedValue(release("0.1.94"));
  updater.on.mockClear();
  await startUpdater();
  updater.downloadUpdate.mockRejectedValue(new Error("Code signature did not pass validation"));

  await handlers.get("update:download")(localEvent);

  await vi.waitFor(() => expect(handlers.get("update:get-state")(localEvent))
    .toMatchObject({ status: "available", version: "0.1.94", installMode: "dmg" }));
});
