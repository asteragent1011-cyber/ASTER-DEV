// The IDE's open folders, one registry per profile (it lives in the
// profile's DATA_DIR, so profiles never see each other's workspaces). A
// workspace names a project folder and, once bound, the one bot task or
// room that works in it.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import { IdePathError, isInside } from "./safe-path.ts";

const assistantSchema = z.object({
  kind: z.enum(["bot", "room"]),
  id: z.string().regex(/^[\w-]+$/),
  threadId: z.string().regex(/^[\w-]+$/),
}).strict();

const workspaceSchema = z.object({
  id: z.string().regex(/^[\w-]+$/),
  root: z.string().min(1),
  name: z.string().min(1).max(200),
  createdAt: z.number(),
  lastOpenedAt: z.number(),
  assistant: assistantSchema.optional(),
  /** The last bot task and the last room used here, to go back to. */
  recent: z.object({ bot: assistantSchema.optional(), room: assistantSchema.optional() }).strict().optional(),
  openTabs: z.array(z.string().max(4096)).max(50).optional(),
}).strict();

export type IdeAssistant = z.infer<typeof assistantSchema>;
export type IdeWorkspace = z.infer<typeof workspaceSchema>;

const MAX_WORKSPACES = 50;

/** Why a folder cannot be a workspace, or null when it can. Whole-disk,
 * home and ASTER's own data folders are refused: an editor and a terminal
 * scoped there are no scope at all. */
export function workspaceRootProblem(root: string, dataDir: string, home = homedir()): string | null {
  if (!isAbsolute(root)) return "choose an absolute folder path";
  if (!existsSync(root)) return "that folder does not exist";
  let real: string;
  try {
    real = realpathSync.native(root);
    if (!statSync(real).isDirectory()) return "that path is not a folder";
  } catch {
    return "that folder cannot be read";
  }
  if (parse(real).root === real) return "choose a project folder, not a whole disk";
  let realHome = home;
  try { realHome = realpathSync.native(home); } catch { /* keep as given */ }
  if (isInside(real, realHome)) return "choose a project folder, not your home folder or one that contains it";
  let realData = dataDir;
  try { realData = realpathSync.native(dataDir); } catch { /* keep as given */ }
  if (isInside(realData, real) || isInside(real, realData)) return "ASTER's own data folder cannot be opened as a project";
  return null;
}

export class IdeWorkspaces {
  private readonly file: string;
  private readonly dataDir: string;
  private items: IdeWorkspace[] = [];

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.file = join(dataDir, "ide-workspaces.json");
    this.load();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const parsed = z.object({ workspaces: z.array(workspaceSchema) }).safeParse(JSON.parse(readFileSync(this.file, "utf8")));
      if (parsed.success) this.items = parsed.data.workspaces;
    } catch {
      // A damaged registry loses the list, never the projects themselves.
      this.items = [];
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, `${JSON.stringify({ workspaces: this.items }, null, 2)}\n`);
  }

  list(): IdeWorkspace[] {
    return [...this.items].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  }

  get(id: string): IdeWorkspace | undefined {
    return this.items.find((item) => item.id === id);
  }

  /** Whether this folder, however it is spelled, is one of them. */
  hasRoot(path: string): boolean {
    try {
      const real = realpathSync.native(path);
      return this.items.some((item) => item.root === real);
    } catch {
      return false;
    }
  }

  /** Whether this thread is a workspace's assistant right now. */
  bindsThread(threadId: string): boolean {
    return this.items.some((item) => item.assistant?.threadId === threadId);
  }

  /** Open (or reopen) a folder. The same folder is one workspace. */
  open(root: string, now = Date.now()): IdeWorkspace {
    const problem = workspaceRootProblem(root, this.dataDir);
    if (problem) throw new IdePathError(400, problem);
    const real = realpathSync.native(root);
    const existing = this.items.find((item) => item.root === real);
    if (existing) {
      existing.lastOpenedAt = now;
      this.save();
      return existing;
    }
    const workspace: IdeWorkspace = { id: randomUUID(), root: real, name: basename(real) || real, createdAt: now, lastOpenedAt: now };
    this.items.push(workspace);
    // Oldest forgotten first; the folders stay where they are.
    if (this.items.length > MAX_WORKSPACES) {
      this.items.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).length = MAX_WORKSPACES;
    }
    this.save();
    return workspace;
  }

  update(id: string, patch: { assistant?: IdeAssistant | null; openTabs?: string[] }): IdeWorkspace | undefined {
    const workspace = this.get(id);
    if (!workspace) return undefined;
    if (patch.assistant === null) delete workspace.assistant;
    else if (patch.assistant) {
      const left = workspace.assistant;
      workspace.assistant = assistantSchema.parse(patch.assistant);
      workspace.recent = { ...(left ? { [left.kind]: left } : {}), ...workspace.recent, [patch.assistant.kind]: workspace.assistant };
    }
    if (patch.openTabs) workspace.openTabs = patch.openTabs.slice(0, 50);
    this.save();
    return workspace;
  }

  remove(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length === before) return false;
    this.save();
    return true;
  }
}
