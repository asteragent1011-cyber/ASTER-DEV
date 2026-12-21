import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { BUILT_IN_DRIVERS } from "../builtIn.ts";
import { configureKiroModel, KiroAgentDriver, kiroHome, kiroModelsFromSession, kiroSignInCommand, kiroWhoamiSignedIn, probeKiroModels } from "./kiro.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A stand-in kiro-cli: --version, and whoami that succeeds only when the
 * KIRO_HOME it runs with holds a sign-in marker. */
function fakeKiro() {
  const dir = mkdtempSync(join(tmpdir(), "aster-kiro-"));
  dirs.push(dir);
  const cli = join(dir, "kiro-cli");
  writeFileSync(cli, `#!/bin/sh
case "$1" in
  --version) echo "kiro-cli 2.40.0" ;;
  whoami) [ -f "\${KIRO_HOME:-$HOME/.kiro}/signed-in" ] && echo '{"accountType":"SocialGoogle","provider":"Google","email":"user@example.com"}' && exit 0; echo "Not logged in" >&2; exit 1 ;;
  *) exit 2 ;;
esac
`);
  chmodSync(cli, 0o755);
  return { dir, cli };
}

describe("Kiro over ACP", () => {
  it("is registered and launches `kiro-cli acp`", () => {
    expect(BUILT_IN_DRIVERS.some((driver) => driver.driverKind === "kiroAgent")).toBe(true);
    expect(KiroAgentDriver.metadata.displayName).toBe("Kiro");
    expect(KiroAgentDriver.install?.command?.darwin).toContain("cli.kiro.dev");
  });

  it("keeps each profile's Kiro sessions in its own home, with the Mac's one Kiro login", () => {
    expect(kiroHome(null, "/data")).toBeNull();
    expect(kiroHome("default", "/Users/me/.aster/profiles/default")).toBe(join("/Users/me/.aster/profiles/default", "engine-homes", "kiro"));
    expect(kiroHome("p-sam", "/Users/me/.aster/profiles/p-sam")).not.toBe(kiroHome("default", "/Users/me/.aster/profiles/default"));
    // no per-profile sign-in: Kiro keeps its login outside KIRO_HOME
    expect(kiroSignInCommand()).toBe("kiro-cli login");
    expect(KiroAgentDriver.install?.signInCommand).toBe("kiro-cli login");
  });

  // The stand-in CLI is a POSIX shell script; Windows cannot run it as a binary.
  it.skipIf(process.platform === "win32")("reports signed out, then ready, from `kiro-cli whoami`", async () => {
    const { dir, cli } = fakeKiro();
    const home = join(dir, "kiro-home");
    const instance = await KiroAgentDriver.create({
      instanceId: "kiro", displayName: "Kiro", enabled: true,
      config: KiroAgentDriver.decodeConfig({ cli }), environment: { KIRO_HOME: home },
    });
    try {
      const out = await instance.snapshot();
      expect(out.state).toBe("available");
      expect(out.authenticated).toBe(false);
      writeFileSync(join(dir, "kiro-home-marker"), "");
      rmSync(home, { recursive: true, force: true });
      const { mkdirSync } = await import("node:fs");
      mkdirSync(home, { recursive: true });
      writeFileSync(join(home, "signed-in"), "");
      expect((await instance.snapshot()).authenticated).toBe(true);
    } finally {
      await instance.dispose();
    }
  });

  it("reads Kiro CLI 3.3's whoami answer as signed in", () => {
    expect(kiroWhoamiSignedIn(true, '{"accountType":"SocialGoogle","provider":"Google","email":"user@example.com"}\n')).toBe(true);
    expect(kiroWhoamiSignedIn(true, '{"accountType":"BuilderId","userId":"u-123"}')).toBe(true);
    expect(kiroWhoamiSignedIn(true, '{"startUrl":"https://example.awsapps.com/start"}')).toBe(true);
    expect(kiroWhoamiSignedIn(true, "{}")).toBe(false);
    expect(kiroWhoamiSignedIn(true, '{"email":""}')).toBe(false);
    expect(kiroWhoamiSignedIn(true, "")).toBe(false);
    expect(kiroWhoamiSignedIn(true, "Logged in as user@example.com")).toBe(true);
    expect(kiroWhoamiSignedIn(true, "Not logged in")).toBe(false);
    expect(kiroWhoamiSignedIn(false, '{"email":"user@example.com"}')).toBe(false);
  });

  it("does not refuse turns for want of an auth method: Kiro rides its own login", () => {
    const source = readFileSync(new URL("./kiro.ts", import.meta.url), "utf8");
    expect(source).toMatch(/pickAuthMethod: \(\) => null,\s*authFailure: "continue",/);
  });

  it("shows as unavailable, not broken, when kiro-cli is not installed", async () => {
    const instance = await KiroAgentDriver.create({
      instanceId: "kiro", displayName: "Kiro", enabled: true,
      config: KiroAgentDriver.decodeConfig({ cli: "/nonexistent/kiro-cli" }), environment: {},
    });
    try {
      expect((await instance.snapshot()).state).toBe("unavailable");
    } finally {
      await instance.dispose();
    }
  });
});

// Kiro CLI 3.13.0's session/new, trimmed to the model option.
const KIRO_CONFIG = [
  { type: "select", id: "mode", currentValue: "vibe", options: [{ value: "vibe", name: "Default" }] },
  {
    type: "select", id: "model", category: "model", currentValue: "auto",
    options: [
      { value: "claude-sonnet-4.5", name: "claude-sonnet-4.5" },
      { value: "auto", name: "auto" },
      { value: "claude-haiku-4.5", name: "claude-haiku-4.5" },
    ],
  },
];

describe("Kiro models", () => {
  const expected = {
    default: "auto",
    options: [
      { id: "auto", label: "Auto (Kiro picks)" },
      { id: "claude-sonnet-4.5", label: "claude-sonnet-4.5" },
      { id: "claude-haiku-4.5", label: "claude-haiku-4.5" },
    ],
  };

  it("lists the plan's models from the model list Kiro gives ASTER, Auto first", () => {
    // Kiro CLI 3.13.0's session/new for clientInfo "openmausbot".
    expect(kiroModelsFromSession({
      models: {
        currentModelId: "auto",
        availableModels: [
          { modelId: "claude-sonnet-4.5", name: "claude-sonnet-4.5" },
          { modelId: "auto", name: "auto" },
          { modelId: "claude-haiku-4.5", name: "claude-haiku-4.5" },
        ],
      },
    })).toEqual(expected);
  });

  it("also reads the model config option Kiro gives other clients", () => {
    expect(kiroModelsFromSession({ configOptions: KIRO_CONFIG })).toEqual(expected);
  });

  it("has no catalog when an older CLI lists no models", () => {
    expect(kiroModelsFromSession({ configOptions: [KIRO_CONFIG[0]] })).toBeNull();
    expect(kiroModelsFromSession(undefined)).toBeNull();
  });

  it("switches models with session/set_model and refuses one the plan does not offer", async () => {
    const calls: unknown[] = [];
    const request = async (method: string, params: unknown) => { calls.push([method, params]); return {}; };
    const sessionModels = [{ modelId: "auto" }, { modelId: "claude-haiku-4.5" }];
    await configureKiroModel({ request, sessionId: "s1", turn: { model: "claude-haiku-4.5" }, sessionModels });
    expect(calls).toEqual([["session/set_model", { sessionId: "s1", modelId: "claude-haiku-4.5" }]]);
    await expect(configureKiroModel({ request, sessionId: "s1", turn: { model: "gone-1" }, sessionModels }))
      .rejects.toThrow("Kiro does not offer gone-1 on this plan");
    // a resumed session lists nothing: ask Kiro and let it answer
    await configureKiroModel({ request, sessionId: "s2", turn: { model: "glm-5" }, sessionModels: [] });
    expect(calls).toHaveLength(2);
  });

  const fakeAcpKiro = (late: boolean) => {
    const dir = mkdtempSync(join(tmpdir(), "aster-kiro-acp-"));
    dirs.push(dir);
    const log = join(dir, "calls.log");
    const cli = join(dir, "kiro-cli");
    writeFileSync(cli, `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\\n")) >= 0) {
    const message = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    appendFileSync(${JSON.stringify(log)}, message.method + "\\n");
    const config = ${JSON.stringify(KIRO_CONFIG)};
    const late = ${late};
    const result = message.method === "session/new"
      ? { sessionId: "sess_1", configOptions: late ? [config[0]] : config }
      : {};
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");
    if (late && message.method === "session/new") {
      setTimeout(() => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", method: "session/update",
        params: { sessionId: "sess_1", update: { sessionUpdate: "config_option_update", configOptions: config } } }) + "\\n"), 50);
    }
  }
});
`);
    chmodSync(cli, 0o755);
    return { cli, log };
  };

  it.skipIf(process.platform === "win32")("asks kiro-cli acp for the models, then deletes the session it opened", async () => {
    const { cli, log } = fakeAcpKiro(false);
    const catalog = await probeKiroModels(cli, { ...process.env });
    expect(catalog.options.map((option) => option.id)).toEqual(["auto", "claude-sonnet-4.5", "claude-haiku-4.5"]);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["initialize", "session/new", "session/delete"]);
  });

  it.skipIf(process.platform === "win32")("waits for models Kiro sends just after answering session/new", async () => {
    const { cli, log } = fakeAcpKiro(true);
    const catalog = await probeKiroModels(cli, { ...process.env });
    expect(catalog.options.map((option) => option.id)).toEqual(["auto", "claude-sonnet-4.5", "claude-haiku-4.5"]);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(["initialize", "session/new", "session/delete"]);
  });
});
