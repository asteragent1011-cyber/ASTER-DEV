import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareVersions,
  dmgAssetName,
  downloadToFile,
  isDeveloperIdSigned,
  latestRelease,
  newerDmg,
  UPDATE_REPO,
} from "./update-fallback.mjs";
import { createManualUpdater } from "./manual-updater.mjs";
import { parse } from "yaml";

const dirs = [];
function temp() { const dir = mkdtempSync(join(tmpdir(), "aster-update-test-")); dirs.push(dir); return dir; }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

function streamResponse(chunks, { status = 200, length } = {}) {
  return {
    status,
    ok: status === 200,
    headers: { get: (name) => (name === "content-length" && length != null ? String(length) : null) },
    body: (async function* () { for (const chunk of chunks) yield Buffer.from(chunk); })(),
  };
}

describe("versions and releases", () => {
  it("compares versions numerically, prereleases first", () => {
    expect(compareVersions("0.1.93", "0.1.92")).toBe(1);
    expect(compareVersions("v0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("0.1.92", "0.1.92")).toBe(0);
    expect(compareVersions("0.2.0-beta.1", "0.2.0")).toBe(-1);
    expect(compareVersions("0.2.0", "0.2.0-beta.1")).toBe(1);
  });

  it("names the dmg the way electron-builder does", () => {
    expect(dmgAssetName("v0.1.93", "arm64")).toBe("ASTER-0.1.93-arm64.dmg");
  });

  it("reads the latest release, and treats 404 (none yet / private repo) as none", async () => {
    const fetchImpl = vi.fn(async () => json(200, {
      tag_name: "v0.1.93",
      assets: [{ name: "ASTER-0.1.93-arm64.dmg", browser_download_url: "https://example/dmg", size: 10 }],
    }));
    expect(await latestRelease({ fetchImpl })).toEqual({ version: "0.1.93", assets: [{ name: "ASTER-0.1.93-arm64.dmg", url: "https://example/dmg", size: 10 }] });
    expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/repos/asteragent1011-cyber/ASTER-Main/releases/latest");
    expect(await latestRelease({ fetchImpl: async () => json(404, {}) })).toBeNull();
    await expect(latestRelease({ fetchImpl: async () => json(500, {}) })).rejects.toThrow("500");
  });

  it("offers a dmg only when the release is newer and has one for this arch", () => {
    const release = { version: "0.1.93", assets: [{ name: "ASTER-0.1.93-arm64.dmg", url: "u", size: 1 }] };
    expect(newerDmg(release, "0.1.92", "arm64")).toMatchObject({ version: "0.1.93", url: "u" });
    expect(newerDmg(release, "0.1.93", "arm64")).toBeNull();
    expect(newerDmg(release, "0.1.92", "x64")).toBeNull();
    expect(newerDmg(null, "0.1.92", "arm64")).toBeNull();
  });
});

describe("update feed", () => {
  const root = new URL("../", import.meta.url);

  it("is the same public repo for electron-updater and the dmg fallback", () => {
    const { publish } = parse(readFileSync(new URL("electron-builder.yml", root), "utf8"));
    expect(publish).toEqual([{ provider: "github", ...UPDATE_REPO, releaseType: "release" }]);
  });

  it("is not shadowed: a package.json build key makes electron-builder ignore the yml", () => {
    expect(JSON.parse(readFileSync(new URL("package.json", root), "utf8"))).not.toHaveProperty("build");
  });
});

describe("downloadToFile", () => {
  it("streams to a .part file, reports progress, then renames into place", async () => {
    const dest = join(temp(), "ASTER.dmg");
    const progress = [];
    await downloadToFile({ url: "u", dest, fetchImpl: async () => streamResponse(["ab", "cd"], { length: 4 }), onProgress: (p) => progress.push(p) });
    expect(readFileSync(dest, "utf8")).toBe("abcd");
    expect(progress).toEqual([50, 100]);
    expect(existsSync(`${dest}.part`)).toBe(false);
  });

  it("never leaves a short download looking finished", async () => {
    const dest = join(temp(), "ASTER.dmg");
    await expect(downloadToFile({ url: "u", dest, fetchImpl: async () => streamResponse(["ab"], { length: 4 }) })).rejects.toThrow("incomplete");
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(`${dest}.part`)).toBe(false);
    await expect(downloadToFile({ url: "u", dest, fetchImpl: async () => streamResponse([], { status: 404 }) })).rejects.toThrow("HTTP 404");
  });
});

describe("signing", () => {
  it("only a Developer ID authority counts as signed", () => {
    expect(isDeveloperIdSigned("Identifier=com.aster.app\nAuthority=Developer ID Application: Someone (ABCDE12345)\n")).toBe(true);
    expect(isDeveloperIdSigned("Identifier=com.aster.app\nSignature=adhoc\n")).toBe(false);
    expect(isDeveloperIdSigned(undefined)).toBe(false);
  });
});

describe("manual updater", () => {
  function make(overrides = {}) {
    const states = [];
    let state = {};
    const setState = (patch) => { state = { ...state, ...patch }; states.push({ ...state }); };
    const deps = {
      setState,
      currentVersion: "0.1.92",
      arch: "arm64",
      fetchImpl: async () => json(404, {}),
      download: vi.fn(async ({ onProgress }) => { onProgress(45); onProgress(100); }),
      openPath: vi.fn(async () => {}),
      ...overrides,
    };
    return { updater: createManualUpdater(deps), deps, states, state: () => state };
  }

  it("says up to date when there is no newer release", async () => {
    const { updater, state } = make();
    await updater.check(true);
    expect(state()).toMatchObject({ status: "idle" });
    expect(state().checkedAt).toBeTypeOf("number");
  });

  it("downloads a newer release dmg with progress and opens it", async () => {
    const { updater, deps, states, state } = make({
      fetchImpl: async () => json(200, { tag_name: "v0.1.93", assets: [{ name: "ASTER-0.1.93-arm64.dmg", browser_download_url: "https://example/dmg", size: 5 }] }),
    });
    await updater.check(true);
    expect(state()).toMatchObject({ status: "available", version: "0.1.93", installMode: "dmg" });
    await updater.download();
    expect(states.some((s) => s.status === "downloading" && s.percent === 45)).toBe(true);
    expect(state()).toMatchObject({ status: "downloaded", message: "Update downloaded — drag ASTER to Applications" });
    expect(state().dmgPath).toMatch(/Downloads[\\/]ASTER-0\.1\.93-arm64\.dmg$/);
    expect(deps.openPath).toHaveBeenCalledWith(state().dmgPath);
    await updater.install();
    expect(deps.openPath).toHaveBeenCalledTimes(2);
  });

  it("turns a failed download into a retryable error", async () => {
    const { updater, state } = make({
      fetchImpl: async () => json(200, { tag_name: "v0.1.93", assets: [{ name: "ASTER-0.1.93-arm64.dmg", browser_download_url: "https://example/dmg", size: 5 }] }),
      download: vi.fn(async () => { throw new Error("download ended early"); }),
    });
    await updater.check();
    await updater.download();
    expect(state()).toMatchObject({ status: "error", retryable: true, message: "download ended early" });
  });

  it("stays quiet on a failed background check", async () => {
    const { updater, state } = make({ fetchImpl: async () => { throw new Error("boom"); } });
    await updater.check(false);
    expect(state().status).toBe("idle");
  });
});
