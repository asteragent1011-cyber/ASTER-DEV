import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { probeGit } from "./git-cli.ts";
import { removeTempDir } from "./testing/cleanup.ts";

const ownGit = mkdtempSync(join(tmpdir(), "omb-git-cli-"));
writeFileSync(join(ownGit, "git"), "#!/bin/sh\n", { mode: 0o755 });
afterAll(() => removeTempDir(ownGit));

function recorder(answers: Record<string, boolean>) {
  const ran: string[] = [];
  const run = async (file: string) => {
    ran.push(file);
    return answers[file] ?? false;
  };
  return { ran, run };
}

describe("probeGit", () => {
  it.runIf(process.platform === "darwin")("never starts Apple's stand-in git when the Command Line Tools are missing", async () => {
    const { ran, run } = recorder({ git: true });
    expect(await probeGit(run, "/usr/bin:/bin", "darwin")).toBe(false);
    expect(ran).toEqual(["/usr/bin/xcode-select"]);
  });

  it.runIf(process.platform === "darwin")("uses Apple's git once the tools are there", async () => {
    const { run } = recorder({ "/usr/bin/xcode-select": true, git: true });
    expect(await probeGit(run, "/usr/bin:/bin", "darwin")).toBe(true);
  });

  it.skipIf(process.platform === "win32")("needs no Apple tools when another git comes first", async () => {
    const { ran, run } = recorder({ git: true });
    expect(await probeGit(run, [ownGit, "/usr/bin"].join(delimiter), "darwin")).toBe(true);
    expect(ran).toEqual(["git"]);
  });

  it("only asks git itself on other systems", async () => {
    const { ran, run } = recorder({});
    expect(await probeGit(run, "/usr/bin", "linux")).toBe(false);
    expect(ran).toEqual(["git"]);
  });
});
