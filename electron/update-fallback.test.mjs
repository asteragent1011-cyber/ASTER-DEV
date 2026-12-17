import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  builtAppPath,
  compareVersions,
  dmgAssetName,
  downloadToFile,
  findSourceClone,
  isAsterRemote,
  isDeveloperIdSigned,
  latestRelease,
  newerDmg,
  readBuildCommit,
  runSourceUpdate,
  sourceCandidates,
  sourceSteps,
  sourceUpdate,
  swapApplication,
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
    expect(isDeveloperIdSigned("Identifier=com.openmausbot.app\nAuthority=Developer ID Application: Someone (ABCDE12345)\n")).toBe(true);
    expect(isDeveloperIdSigned("Identifier=com.openmausbot.app\nSignature=adhoc\n")).toBe(false);
    expect(isDeveloperIdSigned(undefined)).toBe(false);
  });
});

describe("source builds", () => {
  it("looks in the usual clone folders, explicit ASTER_SOURCE_DIR first", () => {
    expect(sourceCandidates({ ASTER_SOURCE_DIR: "/src/aster" }, "/Users/me")).toEqual([
      "/src/aster",
      join("/Users/me", "Projects", "ASTER"),
      join("/Users/me", "Projects", "ASTER-DEV"),
      join("/Users/me", "Developer", "ASTER"),
      join("/Users/me", "Developer", "ASTER-DEV"),
      join("/Users/me", "Code", "ASTER"),
      join("/Users/me", "Code", "ASTER-DEV"),
      join("/Users/me", "ASTER"),
      join("/Users/me", "ASTER-DEV"),
    ]);
  });

  it("recognises the repo over https and ssh, nothing else", () => {
    expect(isAsterRemote("https://github.com/asteragent1011-cyber/ASTER.git\n")).toBe(true);
    expect(isAsterRemote("git@github.com:asteragent1011-cyber/ASTER.git")).toBe(true);
    expect(isAsterRemote("https://github.com/asteragent1011-cyber/ASTER-DEV.git")).toBe(true);
    expect(isAsterRemote("https://github.com/asteragent1011-cyber/ASTER-Main.git")).toBe(false);
    expect(isAsterRemote("https://github.com/milind-soni/OpenMausBot.git")).toBe(false);
    expect(isAsterRemote("https://github.com/someone/ASTER-fork.git")).toBe(false);
  });

  it("finds the first candidate that is a clone of the repo on main", async () => {
    const root = temp();
    const fork = join(root, "fork");
    const clone = join(root, "clone");
    for (const dir of [fork, clone]) { mkdirSync(join(dir, ".git"), { recursive: true }); writeFileSync(join(dir, "package.json"), "{}"); }
    let branch = "main";
    const git = async (dir, args) => {
      if (args[0] === "rev-parse") return `${branch}\n`;
      return dir === fork ? "https://github.com/someone/other.git" : "https://github.com/asteragent1011-cyber/ASTER.git";
    };
    expect(await findSourceClone({ candidates: [join(root, "missing"), fork, clone], git })).toBe(clone);
    expect(await findSourceClone({ candidates: [fork], git })).toBeNull();
    // Offering a build from a clone on another branch could only fail.
    branch = "fix/wip";
    expect(await findSourceClone({ candidates: [clone], git })).toBeNull();
  });

  it("reports origin/main only when it moved past the build commit", async () => {
    const calls = [];
    const git = async (_dir, args) => {
      calls.push(args.join(" "));
      if (args[0] === "rev-parse") return "abcdef1234567890\n";
      if (args[0] === "log") return "feat: something new\n";
      return "";
    };
    expect(await sourceUpdate({ dir: "/c", buildCommit: "abcdef1234567890", git })).toBeNull();
    expect(calls[0]).toBe("fetch --quiet origin main");
    expect(await sourceUpdate({ dir: "/c", buildCommit: "0123456789", git })).toEqual({ commit: "abcdef1234567890", short: "abcdef12", subject: "feat: something new" });
    expect(await sourceUpdate({ dir: "/c", buildCommit: null, git })).toMatchObject({ short: "abcdef12" });
  });

  it("pulls fast-forward only, installs, builds the dmg, then swaps", async () => {
    expect(sourceSteps("arm64").map((step) => [step.command, ...step.args].join(" "))).toEqual([
      "git rev-parse --abbrev-ref HEAD",
      "git pull --ff-only origin main",
      "pnpm install --frozen-lockfile",
      "pnpm package:dmg --arch arm64",
    ]);
    const steps = [];
    const swap = vi.fn(async () => {});
    await runSourceUpdate({
      dir: "/c", arch: "arm64", run: async (step) => (step.id === "branch" ? "main\n" : ""),
      onStep: (step) => steps.push(step.id), swap, exists: () => true,
    });
    expect(steps).toEqual(["branch", "pull", "install", "build", "swap"]);
    expect(swap).toHaveBeenCalledWith(builtAppPath("/c", "arm64"), "/Applications/ASTER.app");
  });

  it("refuses to pull into a clone that is not on main", async () => {
    const run = vi.fn(async () => "feat/wip\n");
    await expect(runSourceUpdate({ dir: "/c", arch: "arm64", run, onStep: () => {}, swap: vi.fn(), exists: () => true }))
      .rejects.toThrow('is on "feat/wip"');
    expect(run).toHaveBeenCalledOnce();
  });

  it("reads the build commit stamped into the packaged package.json", () => {
    const dir = temp();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ asterBuildCommit: "abc123" }));
    expect(readBuildCommit(dir)).toBe("abc123");
    expect(readBuildCommit(join(dir, "missing"))).toBeNull();
  });
});

describe("swapApplication", () => {
  function setup() {
    const root = temp();
    const apps = join(root, "Applications");
    const trash = join(root, "Trash");
    mkdirSync(join(apps, "ASTER.app"), { recursive: true });
    writeFileSync(join(apps, "ASTER.app", "version"), "old");
    mkdirSync(trash);
    const built = join(root, "built", "ASTER.app");
    mkdirSync(built, { recursive: true });
    writeFileSync(join(built, "version"), "new");
    const copy = async (from, to) => { mkdirSync(to, { recursive: true }); writeFileSync(join(to, "version"), readFileSync(join(from, "version"))); };
    let tick = 0;
    return { apps, trash, built, copy, target: join(apps, "ASTER.app"), now: () => ++tick };
  }

  it("puts the new app in place and the old one in the Trash", async () => {
    const { trash, built, copy, target, now } = setup();
    await swapApplication(built, target, { copy, verify: async () => {}, trashDir: trash, now });
    expect(readFileSync(join(target, "version"), "utf8")).toBe("new");
    expect(readdirSync(trash)).toHaveLength(1);
  });

  it("keeps the old app when the new one fails verification", async () => {
    const { apps, trash, built, copy, target, now } = setup();
    await expect(swapApplication(built, target, { copy, verify: async () => { throw new Error("bad seal"); }, trashDir: trash, now })).rejects.toThrow("bad seal");
    expect(readFileSync(join(target, "version"), "utf8")).toBe("old");
    expect(readdirSync(apps)).toEqual(["ASTER.app"]);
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
      buildCommit: "aaaa",
      fetchImpl: async () => json(404, {}),
      git: async () => "",
      runStep: async (step) => (step.id === "branch" ? "main" : ""),
      swap: vi.fn(async () => {}),
      download: vi.fn(async ({ onProgress }) => { onProgress(45); onProgress(100); }),
      openPath: vi.fn(async () => {}),
      restart: vi.fn(),
      findClone: async () => null,
      exists: () => true,
      ...overrides,
    };
    return { updater: createManualUpdater(deps), deps, states, state: () => state };
  }

  it("says up to date when there is no release and no clone", async () => {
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

  it("falls back to building from the clone and streams each step", async () => {
    const { updater, deps, states, state } = make({
      findClone: async () => "/clone",
      git: async (_dir, args) => (args[0] === "rev-parse" ? "bbbbbbbbbbbb" : args[0] === "log" ? "fix: thing" : ""),
    });
    await updater.check();
    expect(state()).toMatchObject({ status: "available", installMode: "source", version: "bbbbbbbb", message: "fix: thing" });
    await updater.download();
    expect(states.filter((s) => s.status === "building").map((s) => s.message)).toEqual([
      "Checking your clone…", "Pulling from GitHub…", "Installing packages…", "Building new .dmg…", "Installing to Applications…",
    ]);
    expect(state()).toMatchObject({ status: "downloaded", message: "Ready to restart" });
    await updater.install();
    expect(deps.restart).toHaveBeenCalledOnce();
  });

  it("turns a failed build into a retryable error", async () => {
    const { updater, state } = make({
      findClone: async () => "/clone",
      git: async (_dir, args) => (args[0] === "rev-parse" ? "bbbb" : ""),
      runStep: async (step) => { if (step.id === "pull") throw new Error("git pull --ff-only origin main failed (exit 1)"); return "main"; },
    });
    await updater.check();
    await updater.download();
    expect(state()).toMatchObject({ status: "error", retryable: true, message: "git pull --ff-only origin main failed (exit 1)" });
  });

  it("stays quiet on a failed background check", async () => {
    const { updater, state } = make({ findClone: async () => { throw new Error("boom"); } });
    await updater.check(false);
    expect(state().status).toBe("idle");
  });
});
