// The ASTER IDE's HTTP surface (/api/ide/*): open folders, files, search,
// read-only git and change hints. Desktop-owner only — request-auth.ts
// refuses paired sessions, phones and shared-server shells before this
// module runs. Every path goes through server/ide/safe-path.ts.
import { z } from "zod";

import { IdeFileConflict, listFolder, makeFolder, readImage, readText, renamePath, writeText } from "../ide/fs.ts";
import { diffBetween, fileAt } from "../checkpoints.ts";
import type { ProposedEdits } from "../ide/file-edits.ts";
import { gitStatus, headText } from "../ide/git.ts";
import { IdePathError } from "../ide/safe-path.ts";
import { listFiles, searchText } from "../ide/search.ts";
import { checkpointOwner, listTimeline, worksIn, type TimelineStore } from "../ide/timeline.ts";
import type { WorkspaceWatchers } from "../ide/watch.ts";
import type { IdeAssistant, IdeWorkspace, IdeWorkspaces } from "../ide/workspaces.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface IdeRouteDeps {
  workspaces: IdeWorkspaces;
  watchers: WorkspaceWatchers;
  store: TimelineStore;
  proposedEdits: Pick<ProposedEdits, "inside">;
  /** Start a new task for this bot that works in `root`; its thread id. */
  bindBot(botId: string, root: string, title: string): string | null;
  /** Point this room's desk at `root` and open a new task in it; its thread id. */
  bindRoom(groupId: string, root: string, title: string): string | null;
}

const WRITE_BODY_LIMIT = 6 * 1024 * 1024;
const KEEPALIVE_MS = 25_000;
const MAX_DIFF_FILES = 2_000;

const openSchema = z.object({ root: z.string().min(1).max(4096) }).strict();
const patchSchema = z.object({ openTabs: z.array(z.string().max(4096)).max(50) }).strict();
const bindSchema = z.object({ kind: z.enum(["bot", "room"]), id: z.string().regex(/^[\w-]+$/), threadId: z.string().regex(/^[\w-]+$/).optional() }).strict();
const writeSchema = z.object({ path: z.string().min(1), content: z.string(), etag: z.string().max(200).nullable() }).strict();
const mkdirSchema = z.object({ path: z.string().min(1) }).strict();
const renameSchema = z.object({ from: z.string().min(1), to: z.string().min(1) }).strict();
const searchSchema = z.object({
  query: z.string().min(1).max(1_000),
  regex: z.boolean().optional(),
  caseSensitive: z.boolean().optional(),
  include: z.string().max(500).optional(),
}).strict();

function fail(ctx: RouteContext, error: unknown) {
  if (error instanceof IdePathError) return ctx.json(ctx.res, error.status, { error: error.message });
  if (error instanceof IdeFileConflict) return ctx.json(ctx.res, 409, { error: error.message, code: "conflict", current: error.current });
  const status = (error as { status?: number })?.status;
  if (typeof status === "number" && status >= 400 && status < 500) return ctx.json(ctx.res, status, { error: (error as Error).message });
  throw error;
}

function abortOnClose(ctx: RouteContext): AbortSignal {
  const controller = new AbortController();
  ctx.res.on("close", () => { if (!ctx.res.writableFinished) controller.abort(); });
  return controller.signal;
}

export function createIdeRoutes(deps: IdeRouteDeps): RouteHandler {
  return async (ctx) => {
    const { path, method, url, res, json } = ctx;
    if (path !== "/api/ide" && !path.startsWith("/api/ide/")) return PASS;
    try {
      if (path === "/api/ide/workspaces") {
        if (method === "GET") return json(res, 200, { workspaces: deps.workspaces.list() });
        if (method === "POST") {
          const parsed = openSchema.safeParse(await ctx.readBody(ctx.req));
          if (!parsed.success) return json(res, 400, { error: "root (absolute folder path) required" });
          return json(res, 200, { workspace: deps.workspaces.open(parsed.data.root) });
        }
        return PASS;
      }

      const checkpoint = path.match(/^\/api\/ide\/checkpoints(?:\/([0-9a-f]{40})\/(diff|file))?$/);
      if (checkpoint && method === "GET") {
        const workspace = deps.workspaces.get(url.searchParams.get("ws") ?? "");
        if (!workspace) return json(res, 404, { error: "no such workspace" });
        return await handleCheckpoint(ctx, deps, workspace, checkpoint[1], checkpoint[2]);
      }

      const m = path.match(/^\/api\/ide\/workspaces\/([\w-]+)(?:\/(.+))?$/);
      if (!m) return PASS;
      const workspace = deps.workspaces.get(m[1]!);
      if (!workspace) return json(res, 404, { error: "no such workspace" });
      const sub = m[2] ?? "";
      return await handleWorkspace(ctx, deps, workspace, sub, method, url);
    } catch (error) {
      return fail(ctx, error);
    }
  };
}

/** The timeline, or one of its checkpoints against the folder as it is now. */
async function handleCheckpoint(ctx: RouteContext, deps: IdeRouteDeps, workspace: IdeWorkspace, hash: string | undefined, view: string | undefined) {
  const { res, json, url } = ctx;
  if (!hash) return json(res, 200, { checkpoints: await listTimeline(deps.store, workspace) });
  const botId = await checkpointOwner(deps.store, workspace, hash);
  if (!botId) return json(res, 404, { error: "no such checkpoint" });
  if (view === "file") {
    const file = await fileAt(botId, workspace.root, hash, url.searchParams.get("path") ?? "");
    return file ? json(res, 200, file) : json(res, 409, { error: "the checkpoint could not be read" });
  }
  const files = await diffBetween(botId, workspace.root, hash, undefined, abortOnClose(ctx));
  if (!files) return json(res, 409, { error: "the checkpoint could not be compared" });
  return json(res, 200, { files: files.slice(0, MAX_DIFF_FILES), ...(files.length > MAX_DIFF_FILES ? { truncated: files.length - MAX_DIFF_FILES } : {}) });
}

async function handleWorkspace(ctx: RouteContext, deps: IdeRouteDeps, workspace: IdeWorkspace, sub: string, method: string, url: URL) {
  const { res, json } = ctx;
  const root = workspace.root;
  switch (`${method} ${sub}`) {
    case "GET ":
      return json(res, 200, { workspace });
    case "PATCH ": {
      const parsed = patchSchema.safeParse(await ctx.readBody(ctx.req));
      if (!parsed.success) return json(res, 400, { error: "openTabs (list of paths) required" });
      return json(res, 200, { workspace: deps.workspaces.update(workspace.id, parsed.data) });
    }
    case "DELETE ":
      deps.workspaces.remove(workspace.id);
      return json(res, 200, { ok: true });
    case "POST bind": {
      const parsed = bindSchema.safeParse(await ctx.readBody(ctx.req));
      if (!parsed.success) return json(res, 400, { error: "kind (bot or room) and id required" });
      const { kind, id, threadId: earlier } = parsed.data;
      // Going back to an assistant used here before continues its task.
      if (earlier && worksIn(deps.store, { kind, id, threadId: earlier }, root)) {
        return json(res, 200, { workspace: deps.workspaces.update(workspace.id, { assistant: { kind, id, threadId: earlier } }) });
      }
      const title = `IDE · ${workspace.name}`;
      const threadId = kind === "bot" ? deps.bindBot(id, root, title) : deps.bindRoom(id, root, title);
      if (!threadId) return json(res, 404, { error: kind === "bot" ? "no such bot" : "no such room" });
      const assistant: IdeAssistant = { kind, id, threadId };
      return json(res, 200, { workspace: deps.workspaces.update(workspace.id, { assistant }) });
    }
    case "POST unbind":
      return json(res, 200, { workspace: deps.workspaces.update(workspace.id, { assistant: null }) });
    case "GET tree":
      return json(res, 200, await listFolder(root, url.searchParams.get("path") ?? ""));
    case "GET file":
      return json(res, 200, readText(root, url.searchParams.get("path") ?? ""));
    case "GET proposed-edits":
      return json(res, 200, deps.proposedEdits.inside(root, url.searchParams.get("thread") ?? "", url.searchParams.get("request") ?? ""));
    case "GET image": {
      const image = readImage(root, url.searchParams.get("path") ?? "");
      res.writeHead(200, {
        "content-type": image.type,
        "content-length": image.content.length,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      return void res.end(image.content);
    }
    case "PUT file": {
      const parsed = writeSchema.safeParse(await ctx.readBody(ctx.req, WRITE_BODY_LIMIT));
      if (!parsed.success) return json(res, 400, { error: "path, content and etag (or null to create) required" });
      return json(res, 200, writeText(root, parsed.data.path, parsed.data.content, parsed.data.etag));
    }
    case "POST mkdir": {
      const parsed = mkdirSchema.safeParse(await ctx.readBody(ctx.req));
      if (!parsed.success) return json(res, 400, { error: "path required" });
      return json(res, 200, makeFolder(root, parsed.data.path));
    }
    case "POST rename": {
      const parsed = renameSchema.safeParse(await ctx.readBody(ctx.req));
      if (!parsed.success) return json(res, 400, { error: "from and to required" });
      return json(res, 200, renamePath(root, parsed.data.from, parsed.data.to));
    }
    case "GET files":
      return json(res, 200, await listFiles(root, abortOnClose(ctx)));
    case "POST search": {
      const parsed = searchSchema.safeParse(await ctx.readBody(ctx.req));
      if (!parsed.success) return json(res, 400, { error: "query required" });
      return json(res, 200, await searchText(root, parsed.data, abortOnClose(ctx)));
    }
    case "GET git/status":
      return json(res, 200, await gitStatus(root));
    case "GET git/head": {
      const content = await headText(root, url.searchParams.get("path") ?? "");
      return json(res, 200, { content });
    }
    case "GET events":
      return streamChanges(ctx, deps, root);
    default:
      return json(res, 404, { error: "no such workspace route" });
  }
}

/** Server-sent change hints for one workspace. Hints only — the client
 * re-reads what it shows — so nothing here is replayed on reconnect. */
function streamChanges(ctx: RouteContext, deps: IdeRouteDeps, root: string) {
  const { res } = ctx;
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.write(": ready\n\n");
  const unsubscribe = deps.watchers.subscribe(root, (batch) => {
    res.write(`event: change\ndata: ${JSON.stringify(batch)}\n\n`);
  });
  const keepalive = setInterval(() => res.write(": keepalive\n\n"), KEEPALIVE_MS);
  ctx.req.on("close", () => {
    clearInterval(keepalive);
    unsubscribe();
  });
}
