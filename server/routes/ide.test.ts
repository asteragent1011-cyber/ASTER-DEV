// The IDE routes as a request reaches them: through the table, on a real
// HTTP server, over a real workspace registry and project folder.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { json, readBody } from "../harness/http.ts";
import type { TimelineStore } from "../ide/timeline.ts";
import { WorkspaceWatchers } from "../ide/watch.ts";
import { IdeWorkspaces } from "../ide/workspaces.ts";
import { dispatchRoutes } from "./table.ts";

// Checkpoints live under DATA_DIR, which config.ts reads when it is imported.
const DATA_ROOT = mkdtempSync(join(tmpdir(), "aster-ide-routes-data-"));
process.env.ASTER_DATA_DIR = DATA_ROOT;
const { createIdeRoutes } = await import("./ide.ts");
const { ProposedEdits } = await import("../ide/file-edits.ts");
const { snapshot } = await import("../checkpoints.ts");
afterAll(() => rmSync(DATA_ROOT, { recursive: true, force: true }));

const servers: Server[] = [];
const folders: string[] = [];
const watchers: WorkspaceWatchers[] = [];
afterEach(async () => {
  for (const w of watchers.splice(0)) w.closeAll();
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => { server.closeAllConnections(); server.close(done); })));
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type TimelineMessages = ReturnType<TimelineStore["messagesFor"]>;

/** A settled turn's two rows: the reply (with its engine) and the digest. */
function turnRows(botId: string, threadId: string, hash: string, turnId: string, at: number): TimelineMessages {
  return [
    { kind: "text", turnId, engine: { instanceId: "claude", driver: "claude", model: "opus" } },
    { kind: "digest", turnId, digest: {
      turnId, botId, threadId, at, durationMs: 1, tools: [], memory: [], reply: `reply ${turnId}`, hookCoverage: "none",
      files: { changed: ["src/main.ts"], added: [], deleted: [] }, checkpoint: { root: "/ignored", hash },
    } },
  ];
}

async function serve() {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "aster-ide-routes-")));
  folders.push(folder);
  const root = join(folder, "project");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "main.ts"), "console.log('hi');\n");
  const data = join(folder, "data");
  mkdirSync(data);
  const bound: string[] = [];
  const messages = new Map<string, TimelineMessages>();
  const watcher = new WorkspaceWatchers({ debounceMs: 20 });
  watchers.push(watcher);
  const proposedEdits = new ProposedEdits();
  const routes = [createIdeRoutes({
    proposedEdits,
    workspaces: new IdeWorkspaces(data),
    watchers: watcher,
    store: {
      bot: (id) => (["bot-1", "bot-2"].includes(id) ? { id } : null),
      group: (id) => (id === "room-1" ? { memberIds: ["bot-1", "bot-2", "deleted"] } : null),
      tasks: (botId) => (botId === "bot-1" ? [{ threadId: "thread-1", cwd: root }, { threadId: "elsewhere", cwd: "/other" }] : []),
      groupTasks: () => [{ threadId: "room-thread", pinnedCwd: root }],
      messagesFor: (threadId) => messages.get(threadId) ?? [],
    },
    bindBot: (botId, cwd, title) => { bound.push(`bot:${botId}:${cwd}:${title}`); return botId === "bot-1" ? "thread-1" : null; },
    bindRoom: (groupId) => { if (groupId === "room-1") return "room-thread"; if (groupId === "busy") throw Object.assign(new Error("room busy"), { status: 409 }); return null; },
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
  return { base, root, call, bound, messages, proposedEdits };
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

  it("goes back to the bot task and the room used here before, without a new task", async () => {
    const { root, call, bound } = await serve();
    const ws = `/api/ide/workspaces/${(await call("POST", "/api/ide/workspaces", { root })).body.workspace.id}`;
    await call("POST", `${ws}/bind`, { kind: "bot", id: "bot-1" });
    const toRoom = (await call("POST", `${ws}/bind`, { kind: "room", id: "room-1" })).body.workspace;
    expect(toRoom).toMatchObject({ assistant: { kind: "room" }, recent: { bot: { id: "bot-1", threadId: "thread-1" }, room: { id: "room-1" } } });
    expect((await call("POST", `${ws}/bind`, toRoom.recent.bot)).body.workspace.assistant).toEqual(toRoom.recent.bot);
    expect(bound).toHaveLength(1);
    expect((await call("POST", `${ws}/bind`, toRoom.recent.room)).body.workspace.assistant).toEqual(toRoom.recent.room);
    // a task that has gone, or works elsewhere, is not continued
    await call("POST", `${ws}/bind`, { kind: "bot", id: "bot-1", threadId: "elsewhere" });
    expect(bound).toHaveLength(2);
  });

  it("lists the bound bot's or room's checkpoints and compares them with the folder", async () => {
    const { root, call, messages } = await serve();
    const id = (await call("POST", "/api/ide/workspaces", { root })).body.workspace.id as string;
    const list = async () => (await call("GET", `/api/ide/checkpoints?ws=${id}`)).body.checkpoints as Array<Record<string, any>>;

    const coder = (await snapshot("bot-1", root, "turn thread-1", undefined, { history: true }))!;
    expect(coder).toMatch(/^[0-9a-f]{40}$/);
    writeFileSync(join(root, "src", "main.ts"), "console.log('coder');\n");
    const reviewer = (await snapshot("bot-2", root, "turn room", undefined, { history: true }))!;
    writeFileSync(join(root, "src", "main.ts"), "console.log('reviewer');\n");
    writeFileSync(join(root, "new.ts"), "1;\n");
    messages.set("thread-1", turnRows("bot-1", "thread-1", coder, "t1", 10));
    messages.set("room-thread", [...turnRows("bot-2", "room-thread", reviewer, "t3", 30), ...turnRows("bot-1", "room-thread", coder, "t2", 20)]);

    // nobody works here yet: nothing is listed, and no hash opens
    expect(await list()).toEqual([]);
    expect((await call("GET", `/api/ide/checkpoints/${coder}/diff?ws=${id}`)).status).toBe(404);

    await call("POST", `/api/ide/workspaces/${id}/bind`, { kind: "bot", id: "bot-1" });
    expect(await list()).toEqual([{
      hash: coder, at: expect.any(Number), label: "turn thread-1", botId: "bot-1",
      turns: [{ threadId: "thread-1", turnId: "t1", at: 10, reply: "reply t1", files: { changed: ["src/main.ts"], added: [], deleted: [] }, engine: { instanceId: "claude", driver: "claude", model: "opus" } }],
    }]);
    expect((await call("GET", `/api/ide/checkpoints/${reviewer}/diff?ws=${id}`)).status).toBe(404);

    await call("POST", `/api/ide/workspaces/${id}/bind`, { kind: "room", id: "room-1" });
    const room = await list();
    expect(room.map((entry) => entry.botId).sort()).toEqual(["bot-1", "bot-2"]);
    expect(room.find((entry) => entry.botId === "bot-1")!.turns.map((turn: { turnId: string }) => turn.turnId)).toEqual(["t1", "t2"]);

    expect((await call("GET", `/api/ide/checkpoints/${reviewer}/diff?ws=${id}`)).body).toEqual({ files: [
      { path: "new.ts", status: "added", additions: 1, deletions: 0 },
      { path: "src/main.ts", status: "changed", additions: 1, deletions: 1 },
    ] });
    const file = (path: string, ws = id) => call("GET", `/api/ide/checkpoints/${coder}/file?ws=${ws}&path=${encodeURIComponent(path)}`);
    expect((await file("src/main.ts")).body).toEqual({ kind: "text", content: "console.log('hi');\n" });
    expect((await file("new.ts")).body).toEqual({ kind: "missing" });
    expect((await file("../data/x")).status).toBe(400);
    expect((await file("src/main.ts", "nope")).status).toBe(404);
    expect((await call("GET", `/api/ide/checkpoints/HEAD/diff?ws=${id}`)).body).toEqual({ from: "inline routes" });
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

  it("serves the file changes an open approval asks for, inside the workspace only", async () => {
    const { root, call, proposedEdits } = await serve();
    const id = (await call("POST", "/api/ide/workspaces", { root })).body.workspace.id as string;
    const change = { kind: "write" as const, content: "x" };
    proposedEdits.set("thread-1", "ask-1", [{ path: join(root, "src", "main.ts"), change }, { path: join(root, "..", "outside.ts"), change }]);
    const url = `/api/ide/workspaces/${id}/proposed-edits?thread=thread-1&request=`;
    expect((await call("GET", `${url}ask-1`)).body).toEqual({ files: [{ path: "src/main.ts", change }], outside: 1 });
    expect((await call("GET", `${url}unknown`)).body).toEqual({ files: [], outside: 0 });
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
