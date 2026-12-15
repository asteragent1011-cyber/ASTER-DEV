// Change hints for an open workspace: one recursive fs.watch per root,
// shared by every listener, closed when the last one leaves. Build and
// dependency folders are dropped before the debounce so a `pnpm install`
// or a packaging run does not wake the editor (or the battery) thousands of
// times a second.
import { readdirSync, statSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

/** Path segments whose changes are never reported. */
export const WATCH_IGNORED = new Set(["node_modules", ".git", "dist", "release", "release-next"]);
export const WATCH_DEBOUNCE_MS = 150;
const MAX_BATCH = 200;
/** Linux has no native recursive watch: one inotify watch per folder, at
 * most this many (the default per-user limit is 8192 on many distros). */
export const LINUX_MAX_WATCHED_DIRS = 2_000;

export interface ChangeBatch {
  /** workspace-relative paths; absent when too many changed to list */
  paths?: string[];
  /** true when the batch overflowed or the watcher could not name a path */
  all?: boolean;
}

/** Null when a change at this path should be ignored, else the path in
 * forward-slash form. */
export function relevantChange(filename: string | null | undefined): string | null | "unknown" {
  if (!filename) return "unknown";
  const rel = filename.replace(/\\/g, "/");
  for (const segment of rel.split("/")) if (WATCH_IGNORED.has(segment)) return null;
  return rel;
}

type Listener = (batch: ChangeBatch) => void;

interface Entry {
  /** one watcher for the root on macOS / Windows; one per folder on Linux,
   * keyed by workspace-relative folder ("" = root) */
  watchers: Map<string, FSWatcher>;
  listeners: Set<Listener>;
  pending: Set<string>;
  all: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export class WorkspaceWatchers {
  private readonly entries = new Map<string, Entry>();
  private readonly debounceMs: number;
  private readonly platform: NodeJS.Platform;

  private readonly maxLinuxDirs: number;

  constructor(opts: { debounceMs?: number; platform?: NodeJS.Platform; maxLinuxDirs?: number } = {}) {
    this.debounceMs = opts.debounceMs ?? WATCH_DEBOUNCE_MS;
    this.platform = opts.platform ?? process.platform;
    this.maxLinuxDirs = opts.maxLinuxDirs ?? LINUX_MAX_WATCHED_DIRS;
  }

  /** Start (or join) watching root. Returns the unsubscribe function. */
  subscribe(root: string, listener: Listener): () => void {
    let entry = this.entries.get(root);
    if (!entry) {
      entry = { watchers: new Map(), listeners: new Set(), pending: new Set(), all: false, timer: null };
      const owned = entry;
      if (this.platform === "darwin" || this.platform === "win32") {
        // Recursive watching is native on macOS and Windows.
        try {
          const watcher = watch(root, { recursive: true }, (_event, filename) => {
            this.record(owned, typeof filename === "string" ? filename : filename ? String(filename) : null);
          });
          watcher.on("error", () => { watcher.close(); owned.watchers.delete(""); });
          owned.watchers.set("", watcher);
        } catch {
          // no hints; the editor still reloads on focus
        }
      } else {
        this.watchFolder(root, "", owned);
      }
      this.entries.set(root, entry);
    }
    entry.listeners.add(listener);
    return () => {
      const current = this.entries.get(root);
      if (!current) return;
      current.listeners.delete(listener);
      if (current.listeners.size) return;
      if (current.timer) clearTimeout(current.timer);
      for (const watcher of current.watchers.values()) watcher.close();
      this.entries.delete(root);
    };
  }

  /** Linux: watch one folder, then its subfolders, skipping ignored ones
   * (node_modules, .git, build output) and stopping at the cap. A folder
   * created later is picked up when its parent reports it. */
  private watchFolder(root: string, rel: string, entry: Entry): void {
    if (entry.watchers.has(rel)) return;
    if (entry.watchers.size >= this.maxLinuxDirs) {
      entry.all = true;
      return;
    }
    const abs = rel ? join(root, ...rel.split("/")) : root;
    let watcher: FSWatcher;
    try {
      watcher = watch(abs, (_event, filename) => {
        const name = typeof filename === "string" ? filename : filename ? String(filename) : null;
        if (!name) { this.record(entry, null); return; }
        const child = rel ? `${rel}/${name}` : name;
        this.record(entry, child);
        if (relevantChange(child) === null) return;
        try {
          if (statSync(join(abs, name)).isDirectory()) this.watchFolder(root, child, entry);
        } catch {
          // removed again, or unreadable
        }
      });
    } catch {
      return;
    }
    watcher.on("error", () => { watcher.close(); entry.watchers.delete(rel); });
    entry.watchers.set(rel, watcher);
    let children: string[] = [];
    try {
      children = readdirSync(abs, { withFileTypes: true }).filter((d) => d.isDirectory() && !WATCH_IGNORED.has(d.name)).map((d) => d.name);
    } catch {
      return;
    }
    for (const name of children) this.watchFolder(root, rel ? `${rel}/${name}` : name, entry);
  }

  /** Exposed for tests: feed one raw watcher event. */
  record(entry: Entry, filename: string | null): void {
    const rel = relevantChange(filename);
    if (rel === null) return;
    if (rel === "unknown") entry.all = true;
    else if (entry.pending.size < MAX_BATCH) entry.pending.add(rel);
    else entry.all = true;
    if (entry.timer) return;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      const batch: ChangeBatch = entry.all ? { all: true } : { paths: [...entry.pending] };
      entry.pending.clear();
      entry.all = false;
      for (const listener of entry.listeners) listener(batch);
    }, this.debounceMs);
  }

  /** Test seam: the shared entry for a root. */
  entryFor(root: string): Entry | undefined {
    return this.entries.get(root);
  }

  closeAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      for (const watcher of entry.watchers.values()) watcher.close();
    }
    this.entries.clear();
  }
}
