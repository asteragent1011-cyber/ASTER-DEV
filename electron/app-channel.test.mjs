import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, describe, expect, it, vi } from "vitest";
import devConfig from "../electron-builder.dev.mjs";
import { sharedAuthDir } from "../server/engine-homes.ts";
import { CHANNEL, CHANNELS, channelEnvironment, readChannel } from "./app-channel.mjs";
import { defaultDataDir, legacyDataDirs } from "./data-dir-migrate.mjs";

const release = parse(readFileSync(new URL("../electron-builder.yml", import.meta.url), "utf8"));
afterEach(() => vi.unstubAllEnvs());

describe("app channel", () => {
  it("is dev only in a package stamped as such", () => {
    const dir = mkdtempSync(join(tmpdir(), "aster-channel-"));
    const file = join(dir, "package.json");
    try {
      writeFileSync(file, JSON.stringify(devConfig.extraMetadata));
      expect(readChannel(file)).toBe(CHANNELS.dev);
      writeFileSync(file, "{}");
      expect(readChannel(file)).toBe(CHANNELS.release);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(CHANNEL).toBe(CHANNELS.release);
  });

  it("gives the two apps no port in common, webhooks included", () => {
    const ports = (channel) => [...channel.serverPorts.flatMap((port) => [port, port + 1]), channel.companionPort, channel.companionControlPort];
    const all = [...ports(CHANNELS.release), ...ports(CHANNELS.dev)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("keeps ASTER Dev out of the installed app's data, and never moves the old folders", () => {
    expect(channelEnvironment(CHANNELS.release, "/home/me")).toEqual({});
    for (const [name, value] of Object.entries(channelEnvironment(CHANNELS.dev, "/home/me"))) vi.stubEnv(name, value);
    expect(defaultDataDir("/home/me")).toBe(join("/home/me", ".aster-dev"));
    expect(sharedAuthDir("/home/me")).toBe(join("/home/me", ".aster-dev", "shared-auth"));
    expect(legacyDataDirs("/home/me")).toEqual([]);
    expect(process.env.ASTER_COMPANION_DIR).toBe(join("/home/me", ".aster-dev-companion"));
  });

  it("packages under its own identity, with no update feed and no install links", () => {
    expect(release.appId).toBe(CHANNELS.release.bundleId);
    expect(devConfig).toMatchObject({ appId: CHANNELS.dev.bundleId, productName: "ASTER Dev", publish: null, dmg: { title: "ASTER Dev" } });
    expect(devConfig).not.toHaveProperty("protocols");
    expect(devConfig.files).toEqual(release.files);
    expect(devConfig.mac.extraResources).toEqual(release.mac.extraResources);
  });

  it("gives ASTER Dev its own Windows installer, shortcut and icon", () => {
    expect(devConfig.nsis).toMatchObject({ ...release.nsis, shortcutName: "ASTER Dev", artifactName: "ASTER-Dev-Setup-${version}.${ext}" });
    expect(devConfig.nsis.artifactName).not.toBe(release.nsis.artifactName);
    expect(devConfig.win.icon).not.toBe(release.win.icon);
    expect(existsSync(new URL(`../${devConfig.win.icon}`, import.meta.url))).toBe(true);
    expect(devConfig.win.extraResources).toEqual(release.win.extraResources);
  });

  it("builds ASTER Dev from plain pnpm package:mac and package:win", () => {
    const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    for (const name of ["package:mac", "package:win"]) {
      expect(scripts[name]).toContain("node scripts/electron-builder.mjs");
      expect(scripts[name]).not.toMatch(/(^|&& )electron-builder /);
    }
  });
});
