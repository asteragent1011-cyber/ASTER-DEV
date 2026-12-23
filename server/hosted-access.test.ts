// A server configured for portal sign-in, which ASTER does not include: it must
// refuse every remote sign-in path, and keep working for its local owner.
// Owned full server, disposable data.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { SessionRegistry } from "./sessions.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 35000 + Math.floor(Math.random() * 5000);
const HOST = "acme.example.test";
let home: string;
let child: ChildProcess | undefined;
let pairedToken: string;

/** `local` is the owner on this computer; anything else arrives as the proxied public host. */
function call(path: string, options: { method?: string; local?: boolean; token?: string; body?: unknown } = {}) {
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: PORT, path, method: options.method ?? "GET", headers: {
      ...(options.local ? {} : { host: HOST, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https" }),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
    } }, (res) => {
      let raw = "";
      res.on("data", (chunk) => { raw += chunk; });
      res.on("end", () => {
        let body: unknown = raw;
        try { body = JSON.parse(raw); } catch { /* static HTML */ }
        resolve({ status: res.statusCode!, body });
      });
    });
    req.on("error", reject);
    req.end(options.body === undefined ? undefined : JSON.stringify(options.body));
  });
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "omb-hosted-server-"));
  const data = join(home, "data");
  mkdirSync(join(home, "static"));
  mkdirSync(data);
  writeFileSync(join(home, "static", "index.html"), "<!doctype html><title>Fixture workspace</title>");
  pairedToken = new SessionRegistry({ file: join(data, "sessions.json") })
    .issue({ label: "Device paired before hosting", scopes: ["admin", "client"] }).token;
  writeFileSync(join(data, "config.json"), JSON.stringify({ signIn: { admins: ["member@example.test"] } }));
  let log = "";
  child = spawn(process.execPath, [join(ROOT, "server/index.ts")], { cwd: ROOT, env: {
    ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    HOME: home, USERPROFILE: home, ASTER_DATA_DIR: data, ASTER_PORT: String(PORT), ASTER_WEBHOOK_PORT: String(PORT + 1),
    ASTER_STATIC_DIR: join(home, "static"), ASTER_BROWSER_CONNECTION: join(home, "browser-connection.json"),
    ASTER_ADMIN_URL: "https://admin.example.test", ASTER_ADMIN_WORKSPACE: "acme", ASTER_ADMIN_MEMBERSHIP: "portal",
    ASTER_PUBLIC_URL: `https://${HOST}`, ASTER_LICENSE_KEY: "fixture-only", ASTER_LOOPBACK_TRUST: "owner",
    // Neither of these may open hosted access: the first is no longer read,
    // the second never grants "admin".
    ASTER_ENTERPRISE_DIR: join(home, "layer"), ASTER_TEST_FEATURES: "admin",
  }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk) => { log += chunk; });
  child.stderr?.on("data", (chunk) => { log += chunk; });
  for (const deadline = Date.now() + 25_000; ;) {
    try { if ((await call("/api/health", { local: true })).status === 200) return; } catch { /* starting */ }
    if (Date.now() > deadline) throw new Error(`Owned hosted fixture failed to start:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}, 30_000);

afterAll(async () => {
  if (child) await waitForExit(child, { signal: "SIGTERM" });
  await removeTempDir(home);
});

describe("a server configured for hosted sign-in", () => {
  it("is never ready and refuses every remote page and portal route", async () => {
    for (const path of ["/api/health/hosted", "/api/auth/hosted/start", "/", "/pair"]) {
      expect((await call(path)).status, path).toBe(503);
    }
  });

  it("does not fall back to pairing codes or emailed codes", async () => {
    for (const path of ["/api/auth/pair", "/api/pair", "/api/auth/pairing", "/api/auth/email/start", "/api/auth/email/verify"]) {
      expect((await call(path, { method: "POST", body: {} })).status, path).toBe(403);
    }
  });

  it("refuses a session issued before the server was hosted", async () => {
    for (const path of ["/api/auth/session", "/api/bots", "/api/config"]) {
      expect((await call(path, { token: pairedToken })).status, path).toBe(503);
    }
  });

  it("keeps the local owner, without hosted features or Full tasks", async () => {
    expect((await call("/api/auth/session", { local: true })).body.kind).toBe("loopback");
    expect((await call("/api/edition", { local: true })).body).toEqual({
      edition: "oss", features: [], notice: expect.stringContaining("no enterprise layer exists"),
    });
    expect((await call("/api/fleet", { local: true })).status).toBe(403);
    const bot = (await call("/api/bots", { method: "POST", local: true, body: { name: "Hosted fixture" } })).body.bot;
    expect((await call(`/api/bots/${bot.id}/tasks`, { method: "POST", local: true, body: { title: "Full", approvalMode: "full" } })).status).toBe(403);
  });
});
