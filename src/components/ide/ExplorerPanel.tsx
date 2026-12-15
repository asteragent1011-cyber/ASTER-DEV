// The project tree: one folder level fetched at a time, git badges from the
// workspace's status, and the few file actions an editor needs.
import { memo, useCallback, useEffect, useImperativeHandle, useState, type Ref } from "react";
import { ChevronDown, ChevronRight, FilePlus, FolderPlus, Loader2, Pencil, RefreshCw } from "lucide-react";

import { cn } from "@/lib/cn";
import { ideApi, type TreeEntry } from "@/lib/ide/api";
import type { gitBadge } from "@/lib/ide/workbench";
import { parentOf } from "@/lib/ide/workbench";

type Decoration = ReturnType<typeof gitBadge> | "folder";

export interface ExplorerHandle {
  /** Re-read these folders (and keep what is expanded). */
  refresh(folders: string[] | "all"): void;
}

const TONE: Record<string, string> = {
  modified: "text-amber-400",
  added: "text-emerald-400",
  untracked: "text-emerald-400",
  deleted: "text-red-400",
  renamed: "text-sky-400",
  conflict: "text-red-500",
};

export const ExplorerPanel = memo(function ExplorerPanel({
  workspaceId,
  workspaceName,
  activePath,
  decorations,
  onOpen,
  onError,
  handleRef,
}: {
  workspaceId: string;
  workspaceName: string;
  activePath?: string;
  decorations: Map<string, Decoration>;
  onOpen: (path: string) => void;
  onError: (message: string) => void;
  handleRef: Ref<ExplorerHandle>;
}) {
  const [folders, setFolders] = useState<Record<string, { entries: TreeEntry[]; truncated: boolean } | "loading">>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  const [creating, setCreating] = useState<{ parent: string; kind: "file" | "dir" } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const load = useCallback(async (path: string) => {
    setFolders((current) => (current[path] && current[path] !== "loading" ? current : { ...current, [path]: "loading" }));
    try {
      const listing = await ideApi.tree(workspaceId, path);
      setFolders((current) => ({ ...current, [path]: listing }));
    } catch (error) {
      setFolders((current) => {
        const next = { ...current };
        delete next[path];
        return next;
      });
      if (path === "") onError(error instanceof Error ? error.message : String(error));
    }
  }, [workspaceId, onError]);

  useEffect(() => {
    setFolders({});
    setExpanded(new Set([""]));
    void load("");
  }, [workspaceId, load]);

  useImperativeHandle(handleRef, () => ({
    refresh(paths) {
      const targets = paths === "all" ? [...expanded] : [...new Set(paths.map(parentOf))].filter((folder) => expanded.has(folder));
      for (const folder of targets) void load(folder);
    },
  }), [expanded, load]);

  const toggle = (path: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else {
        next.add(path);
        if (!folders[path]) void load(path);
      }
      return next;
    });
  };

  const submitCreate = async (name: string) => {
    const target = creating;
    setCreating(null);
    if (!target || !name.trim()) return;
    const path = target.parent ? `${target.parent}/${name.trim()}` : name.trim();
    try {
      if (target.kind === "dir") await ideApi.mkdir(workspaceId, path);
      else await ideApi.write(workspaceId, path, "", null);
      await load(target.parent);
      if (target.kind === "file") onOpen(path);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };

  const submitRename = async (from: string, name: string) => {
    setRenaming(null);
    const clean = name.trim();
    if (!clean || clean === from.slice(from.lastIndexOf("/") + 1)) return;
    const parent = parentOf(from);
    try {
      await ideApi.rename(workspaceId, from, parent ? `${parent}/${clean}` : clean);
      await load(parent);
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };

  const createParent = () => {
    if (!activePath) return "";
    const listing = folders[activePath];
    return listing ? activePath : parentOf(activePath);
  };

  const renderFolder = (path: string, depth: number): React.ReactNode => {
    const listing = folders[path];
    if (!listing || listing === "loading") {
      return (
        <div className="flex items-center gap-1.5 py-0.5 text-[12px] text-ink-tertiary" style={{ paddingLeft: 8 + depth * 12 }}>
          <Loader2 size={12} className="animate-spin" /> Loading…
        </div>
      );
    }
    return (
      <>
        {creating?.parent === path && (
          <NameInput depth={depth} placeholder={creating.kind === "dir" ? "folder name" : "file name"} onSubmit={submitCreate} onCancel={() => setCreating(null)} />
        )}
        {listing.entries.map((entry) => {
          const decoration = decorations.get(entry.path);
          const badge = decoration && decoration !== "folder" ? decoration : null;
          const open = expanded.has(entry.path);
          if (renaming === entry.path) {
            return <NameInput key={entry.path} depth={depth} initial={entry.name} placeholder="new name" onSubmit={(name) => void submitRename(entry.path, name)} onCancel={() => setRenaming(null)} />;
          }
          return (
            <div key={entry.path}>
              <div
                role="treeitem"
                aria-expanded={entry.kind === "dir" ? open : undefined}
                aria-selected={activePath === entry.path}
                tabIndex={0}
                onClick={() => (entry.kind === "dir" ? toggle(entry.path) : onOpen(entry.path))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    if (entry.kind === "dir") toggle(entry.path);
                    else onOpen(entry.path);
                  }
                  if (event.key === "F2") setRenaming(entry.path);
                }}
                className={cn(
                  "group flex cursor-pointer items-center gap-1 rounded-sm py-[3px] pr-2 text-[12.5px] hover:bg-raised/60",
                  activePath === entry.path && "bg-raised text-ink",
                  entry.ignored && "opacity-55",
                )}
                style={{ paddingLeft: 6 + depth * 12 }}
                title={entry.path}
              >
                {entry.kind === "dir" ? (open ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />) : <span className="w-[13px] shrink-0" />}
                <span className={cn("min-w-0 flex-1 truncate", badge && TONE[badge.tone])}>{entry.name}</span>
                <button
                  type="button"
                  aria-label={`Rename ${entry.name}`}
                  onClick={(event) => { event.stopPropagation(); setRenaming(entry.path); }}
                  className="hidden rounded p-0.5 text-ink-tertiary hover:text-ink group-hover:block"
                >
                  <Pencil size={11} />
                </button>
                {badge && <span className={cn("w-3 shrink-0 text-center font-mono text-[11px]", TONE[badge.tone])}>{badge.letter}</span>}
                {decoration === "folder" && <span className="size-1.5 shrink-0 rounded-full bg-amber-400/80" />}
              </div>
              {entry.kind === "dir" && open && renderFolder(entry.path, depth + 1)}
            </div>
          );
        })}
        {listing.truncated && <div className="py-0.5 text-[11px] text-ink-tertiary" style={{ paddingLeft: 8 + depth * 12 }}>Only the first 2,000 entries are shown</div>}
      </>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-ink-secondary" title={workspaceName}>{workspaceName}</span>
        <div className="flex items-center gap-0.5">
          <IconButton label="New file" onClick={() => { const parent = createParent(); setExpanded((s) => new Set(s).add(parent)); setCreating({ parent, kind: "file" }); }}><FilePlus size={14} /></IconButton>
          <IconButton label="New folder" onClick={() => { const parent = createParent(); setExpanded((s) => new Set(s).add(parent)); setCreating({ parent, kind: "dir" }); }}><FolderPlus size={14} /></IconButton>
          <IconButton label="Refresh" onClick={() => { for (const folder of expanded) void load(folder); }}><RefreshCw size={13} /></IconButton>
        </div>
      </div>
      <div role="tree" aria-label="Project files" className="min-h-0 flex-1 overflow-auto px-1 pb-4">
        {renderFolder("", 0)}
      </div>
    </div>
  );
});

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className="rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink">
      {children}
    </button>
  );
}

function NameInput({ depth, initial = "", placeholder, onSubmit, onCancel }: { depth: number; initial?: string; placeholder: string; onSubmit: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="py-0.5 pr-2" style={{ paddingLeft: 6 + depth * 12 }}>
      <input
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSubmit(value);
          if (event.key === "Escape") onCancel();
        }}
        onBlur={onCancel}
        className="w-full rounded border border-accent/60 bg-app px-1.5 py-0.5 text-[12.5px] text-ink outline-none"
      />
    </div>
  );
}
