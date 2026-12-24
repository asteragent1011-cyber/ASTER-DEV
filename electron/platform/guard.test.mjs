import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// OS differences live in electron/platform/ (README.md). These files may still
// ask the OS themselves, each for the reason given; the count is exact, so a
// new check fails and a removed one asks for the entry to shrink.
const ALLOWED = {
  // Shared with the headless server (server/data-dir-lease.ts, server/config.ts),
  // which runs in Docker and on Linux servers and must not load the desktop
  // shell's platform modules.
  "data-dir-lease.mjs": 4,
  "data-dir-migrate.mjs": 1,
  // CommonJS defaults for direct callers (scripts/verify-server-connection.mjs,
  // scripts/cua-linux-release.mjs, tests); the shell passes platform.id.
  "capabilities.cjs": 1,
  "cua-linux.cjs": 1,
  "cua-linux-runtime.cjs": 1,
  // The sandboxed preload cannot import modules; it hands the id to the
  // renderer as window.ogb.platform.
  "preload.cjs": 1,
};

const PLATFORM_CHECK = /\bprocess\.platform\b|\bos\.platform\(|(?<![.\w])platform\(\)/g;
const electronDir = fileURLToPath(new URL("..", import.meta.url));
// Not shell code: vendored libraries, test fixtures, native helper sources
// and bundled resources; and electron/platform itself.
const SKIP = /^(?:platform|vendor|fixtures|resources|dictation-helper)\//;

function shellModules() {
  return readdirSync(electronDir, { recursive: true })
    .map((entry) => relative(electronDir, join(electronDir, String(entry))).replaceAll("\\", "/"))
    .filter((file) => /\.(?:mjs|cjs)$/.test(file) && !/\.(?:node-)?test\./.test(file) && !SKIP.test(file));
}

it("keeps platform checks in electron/platform, apart from the allow-list", () => {
  const found = {};
  for (const file of shellModules()) {
    const count = readFileSync(join(electronDir, file), "utf8").match(PLATFORM_CHECK)?.length ?? 0;
    if (count) found[file] = count;
  }
  expect(found).toEqual(ALLOWED);
});

it("sees the shell's modules", () => {
  expect(shellModules()).toEqual(expect.arrayContaining(["main.mjs", "updater.mjs", "cua.mjs", "preload.cjs"]));
});
