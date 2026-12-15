// Source control, read-only for now: branch and changed files. A click
// opens the file's diff against HEAD. Staging and commits stay in git.
import { memo } from "react";
import { GitBranch, RefreshCw } from "lucide-react";

import { cn } from "@/lib/cn";
import type { GitStatus } from "@/lib/ide/api";
import { baseName, gitBadge, parentOf } from "@/lib/ide/workbench";

const TONE: Record<string, string> = {
  modified: "text-amber-400",
  added: "text-emerald-400",
  untracked: "text-emerald-400",
  deleted: "text-red-400",
  renamed: "text-sky-400",
  conflict: "text-red-500",
};

export const ScmPanel = memo(function ScmPanel({
  status,
  onOpenDiff,
  onRefresh,
}: {
  status: GitStatus | null;
  onOpenDiff: (path: string) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Source control</span>
        <button type="button" aria-label="Refresh" title="Refresh" onClick={onRefresh} className="rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink">
          <RefreshCw size={13} />
        </button>
      </div>
      {!status ? null : !status.repo ? (
        <p className="px-3 text-[12px] text-ink-tertiary">This folder is not a git repository. ASTER still checkpoints each bot turn here.</p>
      ) : (
        <>
          <div className="flex items-center gap-1.5 px-3 pb-2 text-[12px] text-ink">
            <GitBranch size={13} />
            <span className="truncate">{status.branch}</span>
            {(status.ahead || status.behind) ? <span className="text-ink-tertiary">↑{status.ahead ?? 0} ↓{status.behind ?? 0}</span> : null}
          </div>
          <div className="px-3 pb-1 text-[11px] uppercase tracking-wider text-ink-tertiary">Changes · {status.files.length}{status.truncated ? "+" : ""}</div>
          <div className="min-h-0 flex-1 overflow-auto px-1 pb-4">
            {status.files.length === 0 && <p className="px-2 text-[12px] text-ink-tertiary">No changes.</p>}
            {status.files.map((file) => {
              const badge = gitBadge(file);
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => onOpenDiff(file.path)}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-[3px] text-left text-[12.5px] hover:bg-raised/60"
                  title={file.from ? `${file.from} → ${file.path}` : file.path}
                >
                  <span className={cn("truncate", TONE[badge.tone])}>{baseName(file.path)}</span>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-ink-tertiary">{parentOf(file.path)}</span>
                  <span className={cn("w-3 shrink-0 text-center font-mono text-[11px]", TONE[badge.tone])}>{badge.letter}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
});
