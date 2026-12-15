import { afterEach, describe, expect, it, vi } from "vitest";

import { isSaveConflict } from "./api";
import { isProjectPath, memoryDocPath, parseMemoryDocPath, readDocument, writeDocument } from "./documents";

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

afterEach(() => vi.unstubAllGlobals());

describe("editor documents", () => {
  it("tells a bot's memory from a file of the folder", () => {
    expect(parseMemoryDocPath(memoryDocPath("b1"))).toEqual({ botId: "b1", path: "MEMORY.md" });
    expect(parseMemoryDocPath(memoryDocPath("b1", "memory/clients.md"))).toEqual({ botId: "b1", path: "memory/clients.md" });
    expect(isProjectPath(memoryDocPath("b1"))).toBe(false);
    expect(isProjectPath("docs/MEMORY.md")).toBe(true);
  });

  it("reads memory as text tagged with its hash", async () => {
    vi.stubGlobal("fetch", reply(200, { path: "MEMORY.md", text: "- a", hash: "h1", exists: true }));
    expect(await readDocument("ws", memoryDocPath("b1"))).toMatchObject({ kind: "text", content: "- a", etag: "h1" });
  });

  it("saves memory over the hash it was read at and keeps what was stored", async () => {
    const fetched = reply(200, { path: "MEMORY.md", text: "- [redacted]", hash: "h2", exists: true, overview: {} });
    vi.stubGlobal("fetch", fetched);
    expect(await writeDocument("ws", memoryDocPath("b1"), "- secret", "h1")).toEqual({ etag: "h2", content: "- [redacted]" });
    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/bots/b1/memory/file");
    expect(JSON.parse(String(init.body))).toEqual({ path: "MEMORY.md", text: "- secret", expectedHash: "h1" });
  });

  it("turns memory's refusal into the editor's save conflict", async () => {
    vi.stubGlobal("fetch", reply(409, { error: "changed", code: "conflict", current: "- theirs", currentHash: "h3" }));
    const error = await writeDocument("ws", memoryDocPath("b1"), "- mine", "h1").catch((reason: unknown) => reason);
    expect(error).toMatchObject({ status: 409 });
    expect(isSaveConflict((error as { body: unknown }).body)).toBe(true);
    expect((error as { body: unknown }).body).toMatchObject({ current: { etag: "h3", content: "- theirs" } });
  });
});
