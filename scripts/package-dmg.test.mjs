import { afterEach, describe, expect, it } from "vitest";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appPath, asarFiles, auditApp, buildEnv, builtCommit, builderArgs, hasDeveloperId, dmgPath, filesNamingHome, forbiddenPaths, listAsarEntries, parseArgs } from "./package-dmg.mjs";

const fixtures = [];
function fixture() { const dir = mkdtempSync(join(tmpdir(), "aster-dmg-test-")); fixtures.push(dir); return dir; }
afterEach(() => { for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A minimal asar: the four uint32 header fields, then the JSON header. */
function writeAsar(file, header) {
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(json.length + 8, 4);
  head.writeUInt32LE(json.length + 4, 8);
  head.writeUInt32LE(json.length, 12);
  writeFileSync(file, Buffer.concat([head, json]));
}

describe("package:dmg", () => {
  it("builds for the host arch unless told otherwise, and only arm64 or x64", () => {
    expect(parseArgs([], { arch: "arm64", env: {} })).toMatchObject({ arch: "arm64" });
    expect(parseArgs(["--arch", "x64"], { arch: "arm64" })).toMatchObject({ arch: "x64" });
    expect(parseArgs(["--arch=x64"], { arch: "arm64" })).toMatchObject({ arch: "x64" });
    expect(() => parseArgs([], { arch: "ia32" })).toThrow("--arch must be arm64 or x64");
    expect(() => parseArgs(["--universal"])).toThrow("unknown argument");
  });

  it("stages one CUA arch and an arm64-only speech helper on Apple silicon", () => {
    expect(buildEnv("arm64", {})).toEqual({ ASTER_CUA_ARCHES: "arm64", ASTER_CUA_ARCHES_PARTIAL: "1", ASTER_SPEECH_HELPER_ARCHS: "arm64" });
    expect(buildEnv("x64", {})).toEqual({ ASTER_CUA_ARCHES: "x64", ASTER_CUA_ARCHES_PARTIAL: "1" });
  });

  it("writes release-next/ASTER-<version>-<arch>.dmg next to the unpacked app", () => {
    expect(dmgPath("0.1.92", "arm64", "/repo")).toBe(join("/repo", "release-next", "ASTER-0.1.92-arm64.dmg"));
    expect(appPath("arm64", "/repo")).toBe(join("/repo", "release-next", "mac-arm64", "ASTER.app"));
    expect(appPath("x64", "/repo")).toBe(join("/repo", "release-next", "mac", "ASTER.app"));
  });

  it("builds ASTER Dev from the source repo unless the release is asked for", () => {
    expect(parseArgs([], { arch: "arm64", env: {} }).product.name).toBe("ASTER Dev");
    expect(parseArgs(["--dev"], { arch: "arm64", env: { ASTER_RELEASE_BUILD: "1" } }).product.name).toBe("ASTER Dev");
    expect(parseArgs(["--release"], { arch: "arm64", env: {} }).product.name).toBe("ASTER");
    expect(parseArgs([], { arch: "arm64", env: { ASTER_RELEASE_BUILD: "1" } }).product.name).toBe("ASTER");
    expect(parseArgs([], { arch: "arm64", env: { ASTER_RELEASE_BUILD: "true" } }).product.name).toBe("ASTER Dev");
  });

  it("builds ASTER Dev from its own config into its own folder", () => {
    const { product } = parseArgs(["--dev"], { arch: "arm64" });
    expect(dmgPath("0.1.92", "arm64", "/repo", product)).toBe(join("/repo", "release-dev", "ASTER-Dev-0.1.92-arm64.dmg"));
    expect(appPath("arm64", "/repo", product)).toBe(join("/repo", "release-dev", "mac-arm64", "ASTER Dev.app"));
    expect(builderArgs("arm64", { developerId: false, product }).join(" ")).toContain("-c.directories.output=release-dev --config electron-builder.dev.mjs");
    expect(builderArgs("arm64", { developerId: false })).not.toContain("--config");
  });

  it("flags secrets and personal data by name, and nothing else", () => {
    expect(forbiddenPaths([
      "Contents/Resources/server/index.js",
      "Contents/Resources/.env",
      "Contents/Resources/.env.local",
      "Contents/Resources/server/supabase.json",
      "Contents/Resources/x/.aster/profiles/default/bots.json",
      "Contents/Resources/.aster",
      "Contents/Resources/server/sync/supabase-sync.js",
      "Contents/Resources/server/messages.db-wal",
    ])).toEqual([
      "Contents/Resources/.env",
      "Contents/Resources/.env.local",
      "Contents/Resources/server/supabase.json",
      "Contents/Resources/x/.aster/profiles/default/bots.json",
      "Contents/Resources/.aster",
      "Contents/Resources/server/messages.db-wal",
    ]);
  });

  it("reads every path out of an asar header", () => {
    const dir = fixture();
    const file = join(dir, "app.asar");
    writeAsar(file, { files: { "package.json": { size: 2, offset: "0" }, electron: { files: { "main.mjs": { size: 1, offset: "2" }, ".env": { size: 1, offset: "3" } } } } });
    expect(asarFiles(file)).toEqual(["package.json", "electron/", "electron/main.mjs", "electron/.env"]);
    expect(listAsarEntries({ files: {} })).toEqual([]);
  });

  it("reads the build commit stamped into the packaged package.json", () => {
    const app = join(fixture(), "ASTER.app");
    const resources = join(app, "Contents", "Resources");
    mkdirSync(resources, { recursive: true });
    const body = JSON.stringify({ asterBuildCommit: "abc123" });
    const file = join(resources, "app.asar");
    writeAsar(file, { files: { "main.mjs": { size: 2, offset: "0" }, "package.json": { size: body.length, offset: "2" } } });
    appendFileSync(file, `//${body}`);
    expect(builtCommit(app)).toBe("abc123");
  });

  it("refuses source maps and tests, which would publish private source", () => {
    expect(forbiddenPaths(["ui/assets/index.js.map", "electron/main.node-test.mjs", "server/store.test.ts", "server/test-kit.js", "ui/map.js"]))
      .toEqual(["ui/assets/index.js.map", "electron/main.node-test.mjs", "server/store.test.ts"]);
  });

  it("audits files on disk and inside the asar", () => {
    const app = join(fixture(), "ASTER.app");
    const resources = join(app, "Contents", "Resources");
    mkdirSync(join(resources, "server"), { recursive: true });
    writeFileSync(join(resources, "server", "index.js"), "");
    writeAsar(join(resources, "app.asar"), { files: { "package.json": { size: 2, offset: "0" } } });
    expect(auditApp(app)).toEqual([]);

    writeFileSync(join(resources, "supabase.json"), "{}");
    writeAsar(join(resources, "app.asar"), { files: { electron: { files: { ".env": { size: 1, offset: "0" } } } } });
    expect(auditApp(app).sort()).toEqual(["Contents/Resources/app.asar:electron/.env", "Contents/Resources/supabase.json"]);
  });

  it("finds files that carry the builder's home folder path", () => {
    const app = join(fixture(), "ASTER.app");
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "MacOS", "clean"), "/usr/lib/swift");
    writeFileSync(join(app, "Contents", "MacOS", "helper"), Buffer.from("\0\x01/Users/someone/Projects/x.o\0"));
    expect(filesNamingHome(app, "/Users/someone")).toEqual(["Contents/MacOS/helper"]);
  });

  it("seals the app ad-hoc when this Mac has no Developer ID, and signs for real when it does", () => {
    expect(hasDeveloperId("     0 valid identities found\n")).toBe(false);
    expect(hasDeveloperId('  1) ABC "Apple Development: Someone (XYZ)"\n')).toBe(false);
    expect(hasDeveloperId('  1) ABC "Developer ID Application: Someone (XYZ)"\n')).toBe(true);
    const adHoc = builderArgs("arm64", { developerId: false });
    expect(adHoc).toContain("-c.mac.identity=-");
    expect(adHoc).toContain("-c.dmg.sign=false");
    expect(adHoc).toContain("-c.directories.output=release-next");
    expect(builderArgs("arm64", { developerId: true })).not.toContain("-c.mac.identity=-");
    expect(builderArgs("arm64", { developerId: false, commit: "abc123" })).toContain("-c.extraMetadata.asterBuildCommit=abc123");
    expect(builderArgs("arm64", { developerId: false }).some((arg) => arg.includes("asterBuildCommit"))).toBe(false);
  });
});
