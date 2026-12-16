// Where the editor's documents come from: files of the open folder, or a
// bot's own memory. Both are text with a version tag and refuse a stale
// save, so tabs, saves, reloads and merges work the same for either.
import { ApiError } from "@/state/store";
import { MEMORY_INDEX, fetchMemoryDoc, saveMemoryDoc } from "@/lib/memory";
import { ideApi, type FileRead, type SaveConflict } from "./api";

const MEMORY_SCHEME = "bot-memory:";

/** The editor's path for a bot's memory file. */
export function memoryDocPath(botId: string, path: string = MEMORY_INDEX): string {
  return `${MEMORY_SCHEME}${botId}/${path}`;
}

export function parseMemoryDocPath(path: string): { botId: string; path: string } | null {
  if (!path.startsWith(MEMORY_SCHEME)) return null;
  const slash = path.indexOf("/");
  return slash === -1 ? null : { botId: path.slice(MEMORY_SCHEME.length, slash), path: path.slice(slash + 1) };
}

/** Part of the open folder, so it can be named to the assistant and
 * reopened with the folder. */
export function isProjectPath(path: string): boolean {
  return parseMemoryDocPath(path) === null;
}

export async function readDocument(workspaceId: string, path: string): Promise<FileRead> {
  const memory = parseMemoryDocPath(path);
  if (!memory) return ideApi.read(workspaceId, path);
  const doc = await fetchMemoryDoc(memory.botId, memory.path);
  return { path, kind: "text", content: doc.text, etag: doc.hash, size: doc.text.length };
}

/** Save over the version `etag` names. Returns what was stored, which for
 * memory can differ from what was sent: secrets are redacted. Throws the
 * conflict isSaveConflict reads when the document changed since. */
export async function writeDocument(workspaceId: string, path: string, content: string, etag: string | null): Promise<{ etag: string; content: string }> {
  const memory = parseMemoryDocPath(path);
  if (!memory) return { etag: (await ideApi.write(workspaceId, path, content, etag)).etag, content };
  const result = await saveMemoryDoc(memory.botId, memory.path, content, etag ?? undefined);
  if (result.ok) return { etag: result.doc.hash, content: result.doc.text };
  const conflict: SaveConflict = { code: "conflict", current: { etag: result.currentHash, content: result.current } };
  throw new ApiError("This memory changed since you opened it.", 409, { ...conflict });
}
