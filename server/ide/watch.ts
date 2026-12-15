// Change hints for an open workspace: one recursive fs.watch per root,
// shared by every listener, closed when the last one leaves. Build and
// dependency folders are dropped before the debounce so a `pnpm install`
// or a packaging run does not wake the editor (or the battery) thousands of
// times a second.
import { watch, type FSWatcher } from "node:fs";

/** Path segments whose changes are never reported. */
export const WATCH_IGNORED = new Set(["node_modules", ".git", "dist", "release", "release-next"]);
export const WATCH_DEBOUNCE_MS = 150;
const MAX_BATCH = 200;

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
  watcher: FSWatcher | null;
  listeners: Set<Listener>;
  pending: Set<string>;
  all: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export class WorkspaceWatchers {
  private readonly entries = new Map<string, Entry>();
  private readonly debounceMs: number;
  private readonly platform: NodeJS.Platform;

  constructor(opts: { debounceMs?: number; platform?: NodeJS.Platform } = {}) {
    this.debounceMs = opts.debounceMs ?? WATCH_DEBOUNCE_MS;
    this.platform = opts.platform ?? process.platform;
  }

  /** Start (or join) watching root. Returns the unsubscribe function. */
  subscribe(root: string, listener: Listener): () => void {
    let entry = this.entries.get(root);
    if (!entry) {
      entry = { watcher: null, listeners: new Set(), pending: new Set(), all: false, timer: null };
      const owned = entry;
      try {
        // Recursive watching is native on macOS and Windows. Linux (not a
        // target yet) gets top-level changes only rather than one inotify
        // watch per folder of a large repository.
        owned.watcher = watch(root, { recursive: this.platform === "darwin" || this.platform === "win32" }, (_event, filename) => {
          this.record(owned, typeof filename === "string" ? filename : filename ? String(filename) : null);
        });
        owned.watcher.on("error", () => { owned.watcher?.close(); owned.watcher = null; });
      } catch {
        owned.watcher = null;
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
      current.watcher?.close();
      this.entries.delete(root);
    };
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
      entry.watcher?.close();
    }
    this.entries.clear();
  }
}
