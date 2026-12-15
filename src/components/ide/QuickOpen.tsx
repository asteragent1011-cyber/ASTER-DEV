// ⌘P: fuzzy file finder over the workspace's file list.
import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { baseName, parentOf, rankFiles } from "@/lib/ide/workbench";

export function QuickOpen({
  files,
  loading,
  onPick,
  onClose,
}: {
  files: readonly string[];
  loading: boolean;
  onPick: (path: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => rankFiles(query, files, 60), [query, files]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return (
    <div className="absolute inset-0 z-40 flex justify-center bg-black/30 pt-16" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-label="Go to file" className="flex max-h-[60vh] w-[560px] max-w-[90%] flex-col overflow-hidden rounded-lg border border-hairline bg-card shadow-2xl">
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search files by name"
          aria-label="Search files by name"
          onKeyDown={(event) => {
            if (event.key === "Escape") onClose();
            else if (event.key === "ArrowDown") { event.preventDefault(); setIndex((i) => Math.min(results.length - 1, i + 1)); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
            else if (event.key === "Enter" && results[index]) onPick(results[index]!);
          }}
          className="border-b border-hairline bg-transparent px-3 py-2.5 text-[14px] text-ink outline-none"
        />
        <div ref={listRef} role="listbox" className="min-h-0 flex-1 overflow-auto py-1">
          {loading && !files.length && (
            <div className="flex items-center gap-2 px-3 py-2 text-[12px] text-ink-tertiary"><Loader2 size={12} className="animate-spin" /> Listing files…</div>
          )}
          {!loading && !results.length && <div className="px-3 py-2 text-[12px] text-ink-tertiary">No matching files</div>}
          {results.map((path, i) => (
            <button
              key={path}
              type="button"
              role="option"
              aria-selected={i === index}
              data-index={i}
              onMouseEnter={() => setIndex(i)}
              onClick={() => onPick(path)}
              className={cn("flex w-full items-center gap-2 px-3 py-1 text-left text-[13px]", i === index ? "bg-accent/20 text-ink" : "text-ink-secondary")}
            >
              <FileText size={13} className="shrink-0" />
              <span className="shrink-0 text-ink">{baseName(path)}</span>
              <span className="min-w-0 truncate text-[11.5px] text-ink-tertiary">{parentOf(path)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
