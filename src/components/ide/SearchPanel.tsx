// Project-wide search (ripgrep on the server, Node fallback). Results are
// grouped per file; a click opens the file at the match.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { CaseSensitive, Loader2, Regex } from "lucide-react";

import { cn } from "@/lib/cn";
import { ideApi, type SearchMatch } from "@/lib/ide/api";

export const SearchPanel = memo(function SearchPanel({
  workspaceId,
  focusNonce,
  onOpen,
}: {
  workspaceId: string;
  focusNonce: number;
  onOpen: (path: string, line: number, column: number, length: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [include, setInclude] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [state, setState] = useState<{ matches: SearchMatch[]; truncated: boolean; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, [focusNonce]);

  useEffect(() => {
    if (!query.trim()) {
      setState(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setBusy(true);
      ideApi.search(workspaceId, { query, regex, caseSensitive, ...(include.trim() ? { include: include.trim() } : {}) }, controller.signal)
        .then((result) => setState(result))
        .catch((error) => { if (!controller.signal.aborted) setState({ matches: [], truncated: false, error: error instanceof Error ? error.message : String(error) }); })
        .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [workspaceId, query, include, regex, caseSensitive]);

  const grouped = useMemo(() => {
    const out = new Map<string, SearchMatch[]>();
    for (const match of state?.matches ?? []) {
      const list = out.get(match.path) ?? [];
      list.push(match);
      out.set(match.path, list);
    }
    return [...out];
  }, [state]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-1.5 px-3 py-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Search</div>
        <div className="flex items-center gap-1 rounded border border-hairline bg-app px-1.5 focus-within:border-accent/60">
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
            aria-label="Search in workspace"
            className="min-w-0 flex-1 bg-transparent py-1 text-[12.5px] text-ink outline-none"
          />
          <Toggle label="Match case" on={caseSensitive} onClick={() => setCaseSensitive((v) => !v)}><CaseSensitive size={14} /></Toggle>
          <Toggle label="Use regular expression" on={regex} onClick={() => setRegex((v) => !v)}><Regex size={13} /></Toggle>
        </div>
        <input
          value={include}
          onChange={(event) => setInclude(event.target.value)}
          placeholder="files to include, e.g. src/** or *.ts"
          aria-label="Files to include"
          className="w-full rounded border border-hairline bg-app px-1.5 py-1 text-[12px] text-ink outline-none focus:border-accent/60"
        />
        <div className="flex h-4 items-center gap-1.5 text-[11px] text-ink-tertiary">
          {busy && <Loader2 size={11} className="animate-spin" />}
          {state?.error ? <span className="text-red-400">{state.error}</span>
            : state ? <span>{state.matches.length} result{state.matches.length === 1 ? "" : "s"} in {grouped.length} file{grouped.length === 1 ? "" : "s"}{state.truncated ? " (more not shown)" : ""}</span>
            : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-1 pb-4">
        {grouped.map(([path, matches]) => (
          <div key={path} className="mb-1">
            <div className="truncate px-2 py-0.5 text-[12px] font-medium text-ink" title={path}>{path}</div>
            {matches.map((match) => (
              <button
                key={`${match.line}:${match.column}`}
                type="button"
                onClick={() => onOpen(match.path, match.line, match.column, match.length)}
                className="block w-full truncate rounded-sm py-0.5 pl-5 pr-2 text-left font-mono text-[11.5px] text-ink-secondary hover:bg-raised/60"
                title={`${match.path}:${match.line}`}
              >
                <span className="mr-2 text-ink-tertiary">{match.line}</span>
                {highlight(match)}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
});

function highlight(match: SearchMatch) {
  const start = Math.max(0, match.column - 1);
  const lead = Math.max(0, start - 40);
  const text = match.text;
  return (
    <>
      {lead > 0 && "…"}
      {text.slice(lead, start).trimStart()}
      <mark className="rounded-sm bg-amber-400/30 text-ink">{text.slice(start, start + match.length)}</mark>
      {text.slice(start + match.length)}
    </>
  );
}

function Toggle({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} aria-pressed={on} title={label} onClick={onClick} className={cn("rounded p-0.5 text-ink-tertiary hover:text-ink", on && "bg-accent/25 text-ink")}>
      {children}
    </button>
  );
}
