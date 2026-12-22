import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";
import { splitEditorContext } from "../shared/ide/editor-context.ts";

// ASTER IDE end to end on the fake engine: a project folder opened in the IDE
// and bound to a bot gets a fresh task pinned to that folder; a send from the
// IDE carries the editor's context to the engine, which runs in the folder;
// the chat shows the plain text.
it("binds a project folder to a bot task and sends the editor's context with the turn", async () => {
  const project = realpathSync.native(mkdtempSync(join(tmpdir(), "aster-ide-e2e-")));
  mkdirSync(join(project, "src"));
  writeFileSync(join(project, "src", "app.ts"), "export const answer = 41;\n");
  writeFileSync(join(project, "AGENTS.md"), "# Rules\nUse tabs.\n");
  const git = execFileSync(process.platform === "win32" ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]!;
  const fixture = await launchVerificationServer({ ...process.env, ASTER_TEST_GIT_DIR: dirname(git) });
  const api = async (method: string, path: string, body?: unknown, status?: number) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json() as any;
    if (status) expect(response.status, JSON.stringify(result)).toBe(status);
    else expect(response.ok, JSON.stringify(result)).toBe(true);
    return result;
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  const dump = () => JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")) as { prompt: unknown; cwd: string };

  try {
    const catalog = await control(["models"]);
    const model = catalog.instances.find((item: any) => item.instanceId === "claude").models.options[0].id;
    const { bot } = await api("POST", "/api/bots", { name: "Coder", title: "Engineer", modelSelection: { instanceId: "claude", model } });

    // the data folder itself is never a workspace
    await api("POST", "/api/ide/workspaces", { root: fixture.info.dataDir }, 400);
    const { workspace } = await api("POST", "/api/ide/workspaces", { root: project });
    const { workspace: bound } = await api("POST", `/api/ide/workspaces/${workspace.id}/bind`, { kind: "bot", id: bot.id });
    expect(bound.assistant).toMatchObject({ kind: "bot", id: bot.id });
    const threadId = bound.assistant.threadId as string;
    const task = ((await api("GET", "/api/bots?messages=0")).bots as any[])
      .find((each) => each.id === bot.id).tasks.find((each: any) => each.threadId === threadId);
    expect(task).toMatchObject({ cwd: project, title: `IDE · ${workspace.name}` });

    // a malformed context is refused before any turn starts
    await api("POST", `/api/bots/${bot.id}/messages`, { text: "hi", threadId, ide: { root: project, selection: { path: "../x" } } }, 400);

    const ide = {
      root: project,
      name: workspace.name,
      activeFile: "src/app.ts",
      cursor: { line: 1, column: 8 },
      openTabs: ["src/app.ts"],
      memoryFiles: ["AGENTS.md"],
      selection: { path: "src/app.ts", startLine: 1, endLine: 1, text: "export const answer = 41;", language: "typescript" },
      terminal: "\u001b[31mAssertionError: expected 41 to be 42\u001b[0m\nANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
    };
    const sent = await api("POST", `/api/bots/${bot.id}/messages`, { text: "Why is the answer wrong?", threadId, sendId: crypto.randomUUID(), ide });
    expect(sent.threadId).toBe(threadId);
    expect((await control(["wait", "--bot", bot.id, "--task", threadId, "--timeout", "30"])).status).toBe("settled");

    const { cwd } = dump();
    // the engine's stream-json user message, as text
    const prompt = JSON.stringify(dump().prompt);
    expect(realpathSync.native(cwd)).toBe(project);
    expect(prompt).toContain("Why is the answer wrong?");
    expect(prompt).toContain("<editor-context");
    expect(prompt).toContain("export const answer = 41;");
    expect(prompt).toContain("AGENTS.md");
    expect(prompt).toContain("AssertionError: expected 41 to be 42");
    // terminal output is colour-free and secret-redacted before it reaches a model
    expect(prompt).not.toContain("\\u001b[31m");
    expect(prompt).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");

    // the stored message keeps the block; the chat strips it to the typed text
    const thread = await api("GET", `/api/threads/${threadId}/messages`);
    const mine = (thread.messages as any[]).find((message) => message.role === "user");
    const split = splitEditorContext(mine.text);
    expect(split.visible).toBe("Why is the answer wrong?");
    expect(split.context).toMatchObject({ file: "src/app.ts", lines: "1-1" });

    // files the bot or the person edit are read and written through the jail
    const read = await api("GET", `/api/ide/workspaces/${workspace.id}/file?path=${encodeURIComponent("src/app.ts")}`);
    await api("PUT", `/api/ide/workspaces/${workspace.id}/file`, { path: "src/app.ts", content: "export const answer = 42;\n", etag: read.etag });
    await api("PUT", `/api/ide/workspaces/${workspace.id}/file`, { path: "src/app.ts", content: "stale\n", etag: read.etag }, 409);
    await api("GET", `/api/ide/workspaces/${workspace.id}/file?path=${encodeURIComponent("../outside")}`, undefined, 400);
    expect(readFileSync(join(project, "src", "app.ts"), "utf8")).toBe("export const answer = 42;\n");

    // the turn's checkpoint is on the timeline with the turn it belongs to,
    // compares with the folder as it is now, and puts the files back
    const timeline = async () => (await api("GET", `/api/ide/checkpoints?ws=${workspace.id}`)).checkpoints as any[];
    const [before] = await timeline();
    expect(before).toMatchObject({ botId: bot.id, turns: [{ threadId, files: { changed: [], added: [], deleted: [] }, engine: { instanceId: "claude" } }] });
    const { files } = await api("GET", `/api/ide/checkpoints/${before.hash}/diff?ws=${workspace.id}`);
    expect(files).toEqual([{ path: "src/app.ts", status: "changed", additions: 1, deletions: 1 }]);
    const then = await api("GET", `/api/ide/checkpoints/${before.hash}/file?ws=${workspace.id}&path=${encodeURIComponent("src/app.ts")}`);
    expect(then).toEqual({ kind: "text", content: "export const answer = 41;\n" });
    await api("POST", `/api/bots/${bot.id}/checkpoints/restore`, { cwd: project, hash: before.hash });
    expect(readFileSync(join(project, "src", "app.ts"), "utf8")).toBe("export const answer = 41;\n");
    expect((await timeline()).map((entry) => entry.label)).toContain("before restore");

    // switching the workspace to a room moves the room's desk to the folder
    // and opens a room task there; the room's turns then run in it too
    const second = (await api("POST", "/api/bots", { name: "Reviewer", title: "Reviewer", modelSelection: { instanceId: "claude", model } })).bot;
    const created = await api("POST", "/api/groups", { memberIds: [bot.id, second.id], name: "Dev room" });
    const group = created.group ?? created;
    await api("PATCH", `/api/groups/${group.id}/setup`, { action: "skip" });
    const { workspace: roomBound } = await api("POST", `/api/ide/workspaces/${workspace.id}/bind`, { kind: "room", id: group.id });
    expect(roomBound.assistant).toMatchObject({ kind: "room", id: group.id });
    const room = ((await api("GET", "/api/bots?messages=0")).groups as any[]).find((each) => each.id === group.id);
    expect(room.cwd).toBe(project);
    expect((room.tasks as any[]).some((each) => each.threadId === roomBound.assistant.threadId)).toBe(true);
    const roomSend = await api("POST", `/api/groups/${group.id}/messages`, {
      text: "@Coder check the fix", threadId: roomBound.assistant.threadId, sendId: crypto.randomUUID(),
      ide: { root: project, name: workspace.name, activeFile: "src/app.ts", openTabs: ["src/app.ts"] },
    });
    expect(roomSend.threadId ?? roomBound.assistant.threadId).toBe(roomBound.assistant.threadId);
    // a room member's turn is checkpointed in the IDE's folder as well
    await expect.poll(async () => (await timeline()).filter((entry) =>
      entry.turns.some((turn: any) => turn.threadId === roomBound.assistant.threadId)).map((entry) => entry.botId), { timeout: 30_000 }).toEqual([bot.id]);
    // going back to the blob continues its task instead of opening another
    const { workspace: back } = await api("POST", `/api/ide/workspaces/${workspace.id}/bind`, roomBound.recent.bot);
    expect(back.assistant).toEqual(bound.assistant);

    // the dev team: three bots and a room led by the architect, in the folder
    const team = await api("POST", "/api/room-presets/dev-team", { cwd: project }, 201);
    const snapshot = await api("GET", "/api/bots?messages=0");
    const teamRoom = (snapshot.groups as any[]).find((each) => each.id === team.room.id);
    const architect = team.bots.find((each: any) => each.name === "Architect");
    expect(teamRoom).toMatchObject({ cwd: project, memberIds: team.bots.map((each: any) => each.id), defaultResponder: { kind: "auto", fallbackBotId: architect.id } });
    expect((snapshot.bots as any[]).find((each) => each.id === architect.id)).toMatchObject({ title: "Software architect", soul: expect.stringContaining("lead of a small software team") });
    const { workspace: teamBound } = await api("POST", `/api/ide/workspaces/${workspace.id}/bind`, { kind: "room", id: team.room.id });
    // a goal goes to the lead, who decides when it is done
    await api("POST", `/api/groups/${team.room.id}/messages`, { text: "Keep going until the tests pass", threadId: teamBound.assistant.threadId, sendId: crypto.randomUUID(), mode: "goal", ide: { root: project, name: workspace.name, openTabs: [] } });
    await expect.poll(async () => ((await api("GET", `/api/threads/${teamBound.assistant.threadId}/messages`)).messages as any[])
      .find((message) => message.kind === "goal.run")?.goalRun, { timeout: 30_000 }).toMatchObject({ coordinatorBotId: architect.id, goal: "Keep going until the tests pass" });
    const unbound = await api("POST", `/api/ide/workspaces/${workspace.id}/unbind`);
    expect(unbound.workspace.assistant).toBeUndefined();
  } finally {
    await fixture.close();
    rmSync(project, { recursive: true, force: true });
  }
}, 180_000);
