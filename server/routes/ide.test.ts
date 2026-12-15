// The IDE routes as a request reaches them: through the table, on a real
// HTTP server, over a real workspace registry and project folder.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import { WorkspaceWatchers } from "../ide/watch.ts";
import { IdeWorkspaces } from "../ide/workspaces.ts";
import { createIdeRoutes } from "./ide.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
const folders: string[] = [];
const watchers: WorkspaceWatchers[] = [];
afterEach(async () => {
  for (const w of watchers.splice(0)) w.closeAll();
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => { server.closeAllConnections(); server.close(done); })));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

async function serve() {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "aster-ide-routes-")));
  folders.push(folder);
  const root = join(folder, "project");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "main.ts"), "console.log('hi');\n");
  const data = join(folder, "data");
  mkdirSync(data);
  const bound: string[] = [];
  const watcher = new WorkspaceWatchers({ debounceMs: 20 });
  watchers.push(watcher);
  const routes = [createIdeRoutes({
    workspaces: new IdeWorkspaces(data),
    watchers: watcher,
    bindBot: (botId, cwd, title) => { bound.push(`bot:${botId}:${cwd}:${title}`); return botId === "bot-1" ? "thread-1" : null; },
    bindRoom: (groupId) => { if (groupId === "busy") throw Object.assign(new Error("room busy"), { status: 409 }); return null; },
  })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      const handled = await dispatchRoutes(routes, {
        req, res, url, path: url.pathname, method: req.method ?? "GET",
        auth: { kind: "loopback", scopes: ["admin", "client"] }, json, readBody,
      });
      if (!handled) json(res, 404, { from: "inline routes" });
    } catch (error) {
      json(res, 500, { error: String(error) });
    }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  return { base, root, call, bound };
}

describe("/api/ide through the route table", () => {
  it("opens a folder, browses, edits with conflicts, and binds an assistant", async () => {
    const { root, call, bound } = await serve();
    expect((await call("POST", "/api/ide/workspaces", { root: "relative" })).status).toBe(400);
    const opened = await call("POST", "/api/ide/workspaces", { root });
    expect(opened.status).toBe(200);
    const id = opened.body.workspace.id as string;
    const ws = `/api/ide/workspaces/${id}`;
    expect((await call("GET", "/api/ide/workspaces")).body.workspaces).toHaveLength(1);

    expect((await call("GET", `${ws}/tree`)).body.entries).toEqual([{ name: "src", path: "src", kind: "dir" }]);
    expect((await call("GET", `${ws}/tree?path=../..`)).status).toBe(400);
    const file = await call("GET", `${ws}/file?path=src/main.ts`);
    expect(file.body).toMatchObject({ kind: "text", content: "console.log('hi');\n" });

    const saved = await call("PUT", `${ws}/file`, { path: "src/main.ts", content: "v2\n", etag: file.body.etag });
    expect(saved.status).toBe(200);
    const stale = await call("PUT", `${ws}/file`, { path: "src/main.ts", content: "v3\n", etag: file.body.etag });
    expect(stale).toMatchObject({ status: 409, body: { code: "conflict", current: { content: "v2\n" } } });

    expect((await call("POST", `${ws}/search`, { query: "v2" })).body.matches).toHaveLength(1);
    expect((await call("GET", `${ws}/files`)).body.files).toEqual(["src/main.ts"]);
    expect((await call("GET", `${ws}/git/status`)).body).toEqual({ repo: false, files: [] });

    const bind = await call("POST", `${ws}/bind`, { kind: "bot", id: "bot-1" });
    expect(bind.body.workspace.assistant).toEqual({ kind: "bot", id: "bot-1", threadId: "thread-1" });
    expect(bound).toEqual([`bot:bot-1:${root}:IDE · project`]);
    expect((await call("POST", `${ws}/bind`, { kind: "bot", id: "ghost" })).status).toBe(404);
    expect((await call("POST", `${ws}/bind`, { kind: "room", id: "busy" })).status).toBe(409);

    expect((await call("GET", "/api/ide/workspaces/nope/tree")).status).toBe(404);
    expect((await call("GET", "/api/ideas")).body).toEqual({ from: "inline routes" });
  });

  it("serves pictures for the preview and nothing else", async () => {
    const { base, root, call } = await serve();
    const id = (await call("POST", "/api/ide/workspaces", { root })).body.workspace.id as string;
    const ws = `/api/ide/workspaces/${id}`;
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    writeFileSync(join(root, "src", "Shot.PNG"), png);
    writeFileSync(join(root, "src", "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>");
    writeFileSync(join(root, "..", "outside.png"), png);

    expect((await call("GET", `${ws}/file?path=src/Shot.PNG`)).body).toMatchObject({ kind: "image", size: png.length, version: expect.any(String) });
    const image = await fetch(`${base}${ws}/image?path=src/Shot.PNG`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await image.arrayBuffer()).equals(png)).toBe(true);

    // SVG is source text, never served as a document that could run scripts
    expect((await call("GET", `${ws}/file?path=src/icon.svg`)).body.kind).toBe("text");
    expect((await call("GET", `${ws}/image?path=src/icon.svg`)).status).toBe(400);
    expect((await call("GET", `${ws}/image?path=src/main.ts`)).status).toBe(400);
    expect((await call("GET", `${ws}/image?path=../outside.png`)).status).toBe(400);
    expect((await call("GET", `${ws}/image?path=src/none.png`)).status).toBe(404);
  });

  it("streams change hints for files saved in the workspace", async () => {
    const { base, root, call } = await serve();
    const id = (await call("POST", "/api/ide/workspaces", { root })).body.workspace.id as string;
    const controller = new AbortController();
    const response = await fetch(`${base}/api/ide/workspaces/${id}/events`, { signal: controller.signal });
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let seen = decoder.decode((await reader.read()).value);
    expect(seen).toContain(": ready");
    // give the native watcher a moment to arm before the change
    await new Promise((done) => setTimeout(done, 100));
    writeFileSync(join(root, "src", "main.ts"), "changed\n");
    const deadline = Date.now() + 3_000;
    // a read that never resolves must fail the test, not hang it
    while (!seen.includes("event: change") && Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<null>((done) => setTimeout(() => done(null), deadline - Date.now())),
      ]);
      if (!chunk || chunk.done) break;
      seen += decoder.decode(chunk.value);
    }
    expect(seen).toContain("event: change");
    expect(seen).toContain("src/main.ts");
    controller.abort();
  });
});
