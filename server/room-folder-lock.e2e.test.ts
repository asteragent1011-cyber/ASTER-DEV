import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

// One folder, one writer: a 1:1 task and a room bound to the same project
// folder must not run at once. 1:1 turns claim the folder; room turns share
// it among members without a claim, so each side has to ask about the other.
it("keeps a 1:1 task and a room out of the same folder at the same time", async () => {
  const project = realpathSync.native(mkdtempSync(join(tmpdir(), "aster-folder-lock-")));
  const scratch = mkdtempSync(join(tmpdir(), "aster-folder-lock-release-"));
  const release = join(scratch, "release");
  const git = execFileSync(process.platform === "win32" ? "where" : "which", ["git"], { encoding: "utf8" }).split(/\r?\n/)[0]!;
  const fixture = await launchVerificationServer({
    ...process.env,
    ASTER_TEST_GIT_DIR: dirname(git),
    FAKE_CLAUDE_MODE: "hang",
    FAKE_CLAUDE_RELEASE: release,
  });
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, {
      method, headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const ok = async (method: string, path: string, body?: unknown) => {
    const result = await api(method, path, body);
    expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
    return result.body;
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  const bots = async () => (await ok("GET", "/api/bots?messages=0")).bots as any[];
  const groups = async () => (await ok("GET", "/api/bots?messages=0")).groups as any[];
  const until = async (check: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 200; i++) {
      if (await check()) return;
      await new Promise((done) => setTimeout(done, 50));
    }
    throw new Error(`timed out waiting for ${what}`);
  };

  try {
    const catalog = await control(["models"]);
    const model = catalog.instances.find((item: any) => item.instanceId === "claude").models.options[0].id;
    const coder = (await ok("POST", "/api/bots", { name: "Coder", title: "Engineer", modelSelection: { instanceId: "claude", model } })).bot;
    const reviewer = (await ok("POST", "/api/bots", { name: "Reviewer", title: "Engineer", modelSelection: { instanceId: "claude", model } })).bot;
    const { group } = await ok("POST", "/api/groups", { name: "Pair", memberIds: [reviewer.id], setup: { bulletin: "", defaultResponder: { kind: "everyone" } } });

    const { workspace } = await ok("POST", "/api/ide/workspaces", { root: project });
    const coderThread = (await ok("POST", `/api/ide/workspaces/${workspace.id}/bind`, { kind: "bot", id: coder.id })).workspace.assistant.threadId as string;
    await ok("POST", `/api/ide/workspaces/${workspace.id}/bind`, { kind: "room", id: group.id });

    // The 1:1 task is working in the folder: the room refuses, and says why.
    await ok("POST", `/api/bots/${coder.id}/messages`, { text: "edit the app", threadId: coderThread });
    await until(async () => (await bots()).find((bot) => bot.id === coder.id)?.busy === true, "the 1:1 turn to start");
    const refused = await api("POST", `/api/groups/${group.id}/messages`, { text: "review the app" });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.error).toMatch(/working in this room's folder/);

    writeFileSync(release, "");
    await until(async () => (await bots()).find((bot) => bot.id === coder.id)?.busy === false, "the 1:1 turn to end");
    rmSync(release);

    // Now the room works there: the 1:1 task refuses in turn.
    await ok("POST", `/api/groups/${group.id}/messages`, { text: "review the app" });
    await until(async () => Boolean((await groups()).find((each) => each.id === group.id)?.busyBotId), "the room turn to start");
    // A 1:1 send is accepted and then says in the chat why it could not start.
    await ok("POST", `/api/bots/${coder.id}/messages`, { text: "edit again", threadId: coderThread });
    await until(async () => {
      const coderNow = (await ok("GET", "/api/bots?messages=20")).bots.find((bot: any) => bot.id === coder.id);
      const task = coderNow.tasks.find((each: any) => each.threadId === coderThread);
      const messages = (task?.messages ?? coderNow.messages) as any[];
      return messages.some((message) => /working in this project folder/.test(message.tool?.name ?? ""));
    }, "the 1:1 task to report the busy folder");
    expect((await bots()).find((bot) => bot.id === coder.id)?.busy).toBe(false);

    writeFileSync(release, "");
    await until(async () => !(await groups()).find((each) => each.id === group.id)?.busyBotId, "the room turn to end");
  } finally {
    writeFileSync(release, "");
    await fixture.close();
    rmSync(project, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}, 120_000);
