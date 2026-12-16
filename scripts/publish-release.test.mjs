import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { parseArgs, releaseArgs, releaseFiles, verifyFeed } from "./publish-release.mjs";

const fixtures = [];
afterEach(() => { for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A release folder whose feed matches its files. */
function release({ version = "0.1.93", targets = ["dmg", "zip"] } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "aster-release-test-"));
  fixtures.push(directory);
  const files = targets.map((extension) => {
    const url = `ASTER-${version}-arm64.${extension}`;
    writeFileSync(join(directory, url), extension);
    return { url, size: extension.length, sha512: createHash("sha512").update(extension).digest("base64") };
  });
  writeFileSync(join(directory, "latest-mac.yml"), stringify({ version, files }));
  return directory;
}

describe("release:publish", () => {
  it("parses its flags and rejects anything else", () => {
    expect(parseArgs([])).toEqual({ dryRun: false, draft: false, skipBuild: false, notesFile: null });
    expect(parseArgs(["--draft", "--skip-build", "--dry-run"])).toMatchObject({ dryRun: true, draft: true, skipBuild: true });
    expect(() => parseArgs(["--notes-file"])).toThrow("unknown argument");
    expect(() => parseArgs(["--publish"])).toThrow("unknown argument");
  });

  it("uploads only compiled artifacts, to the public repository", () => {
    const args = releaseArgs({ version: "0.1.93", directory: "/out", draft: false, notesFile: null });
    expect(args.slice(0, 5)).toEqual(["release", "create", "v0.1.93", "--repo", "asteragent1011-cyber/ASTER-Main"]);
    expect(args.slice(-5)).toEqual(releaseFiles("0.1.93").map((name) => join("/out", name)));
    expect(args).not.toContain("--generate-notes");
    expect(args).not.toContain("--draft");
    expect(releaseArgs({ version: "0.1.93", directory: "/out", draft: true, notesFile: "/n.md" })).toEqual(expect.arrayContaining(["--draft", "--notes-file", "/n.md"]));
  });

  it("accepts a feed that matches the dmg and zip", async () => {
    await expect(verifyFeed(release(), "0.1.93")).resolves.toBeUndefined();
  });

  it("refuses a stale, incomplete or altered build", async () => {
    await expect(verifyFeed(release({ version: "0.1.92" }), "0.1.93")).rejects.toThrow("is for 0.1.92");
    await expect(verifyFeed(release({ targets: ["dmg"] }), "0.1.93")).rejects.toThrow("expected");
    const altered = release();
    writeFileSync(join(altered, "ASTER-0.1.93-arm64.zip"), "piz");
    await expect(verifyFeed(altered, "0.1.93")).rejects.toThrow("does not match");
  });
});
