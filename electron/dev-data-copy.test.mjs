import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COPY_REQUEST, copyReleaseData, requestReleaseCopy, wantsReleaseCopy } from "./dev-data-copy.mjs";
import { readRegistry, writeRegistry } from "./profiles.mjs";

const dirs = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function home() {
  const dir = mkdtempSync(join(tmpdir(), "aster-dev-copy-"));
  dirs.push(dir);
  return dir;
}
const registry = { version: 1, activeProfileId: "default", profiles: [{ id: "default", name: "Me", createdAt: "2026-12-18T00:00:00.000Z" }, { id: "p-two", name: "Two", createdAt: "2026-12-18T00:00:00.000Z" }] };

function releaseFolder(root) {
  writeRegistry(root, registry);
  for (const id of ["default", "p-two"]) {
    const dir = join(root, "profiles", id);
    mkdirSync(join(dir, "workspaces", "bot-1"), { recursive: true });
    writeFileSync(join(dir, "bots.json"), JSON.stringify({ bots: [{ id: "bot-1", cwd: join(dir, "workspaces", "bot-1"), other: "/Users/someone/code" }] }));
    writeFileSync(join(dir, "messages.db"), `db of ${id}`);
    writeFileSync(join(dir, "aster-server.lease"), "pid");
  }
  mkdirSync(join(root, "shared-auth"));
  writeFileSync(join(root, "shared-auth", "token"), "t");
  symlinkSync(join(root, "shared-auth", "token"), join(root, "profiles", "default", "linked-token"));
}

describe("ASTER Dev's copy of the installed app's data", () => {
  it("is wanted on a first launch and when asked for, and not otherwise", () => {
    const dev = join(home(), ".aster-dev");
    expect(wantsReleaseCopy(dev)).toBe(true);
    writeRegistry(dev, registry);
    expect(wantsReleaseCopy(dev)).toBe(false);
    requestReleaseCopy(dev);
    expect(wantsReleaseCopy(dev)).toBe(true);
  });

  it("copies every profile, points saved paths at Dev's folder and leaves the original alone", () => {
    const base = home();
    const release = join(base, ".aster");
    const dev = join(base, ".aster-dev");
    releaseFolder(release);
    mkdirSync(join(dev, "profiles", "default"), { recursive: true });
    writeFileSync(join(dev, "profiles", "default", "only-in-dev"), "x");
    requestReleaseCopy(dev);

    expect(copyReleaseData({ from: release, to: dev })).toBe("copied");

    expect(readRegistry(dev)).toEqual(registry);
    expect(existsSync(join(dev, COPY_REQUEST))).toBe(false);
    expect(existsSync(join(dev, "profiles", "default", "only-in-dev"))).toBe(false);
    for (const id of ["default", "p-two"]) {
      const bots = JSON.parse(readFileSync(join(dev, "profiles", id, "bots.json"), "utf8"));
      expect(bots.bots[0].cwd).toBe(join(dev, "profiles", id, "workspaces", "bot-1"));
      expect(bots.bots[0].other).toBe("/Users/someone/code");
      expect(readFileSync(join(dev, "profiles", id, "messages.db"), "utf8")).toBe(`db of ${id}`);
      expect(existsSync(join(dev, "profiles", id, "aster-server.lease"))).toBe(false);
      expect(JSON.parse(readFileSync(join(release, "profiles", id, "bots.json"), "utf8")).bots[0].cwd).toBe(join(release, "profiles", id, "workspaces", "bot-1"));
      expect(existsSync(join(release, "profiles", id, "aster-server.lease"))).toBe(true);
    }
    expect(readFileSync(join(dev, "shared-auth", "token"), "utf8")).toBe("t");
    expect(lstatSync(join(dev, "profiles", "default", "linked-token")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(dev, "profiles", "default", "linked-token"))).toBe(join(release, "shared-auth", "token"));
    expect(existsSync(join(dev, "profiles.copying"))).toBe(false);
    expect(existsSync(join(dev, "profiles.replaced"))).toBe(false);
  });

  it("starts fresh, and forgets the request, when the installed app has no profiles", () => {
    const base = home();
    const dev = join(base, ".aster-dev");
    requestReleaseCopy(dev);
    expect(copyReleaseData({ from: join(base, ".aster"), to: dev })).toBe("nothing");
    expect(existsSync(join(dev, COPY_REQUEST))).toBe(false);
  });

  it("keeps the request when the copy fails part way, so the next launch tries again", () => {
    const base = home();
    const release = join(base, ".aster");
    const dev = join(base, ".aster-dev");
    releaseFolder(release);
    requestReleaseCopy(dev);
    const clone = () => { throw new Error("disk full"); };
    expect(() => copyReleaseData({ from: release, to: dev, clone })).toThrow("disk full");
    expect(wantsReleaseCopy(dev)).toBe(true);
  });
});
