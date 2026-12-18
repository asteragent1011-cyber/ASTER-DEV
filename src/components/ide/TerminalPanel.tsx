// The bottom panel's terminals: xterm.js in the window, the shell in
// Electron's main process (electron/ide-pty.mjs), scoped to the workspace
// folder. "Send to ASTER" hands the selection — or the last screenful — to
// the assistant as terminal context. A dev server's local address offers
// "Open preview" (PreviewPane).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Globe, Plus, Sparkles, X } from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { terminalTail } from "@/lib/ide/workbench";
import { createLocalUrlWatcher, previewLabel } from "@/lib/ide/preview";

export interface TerminalHandle {
  /** The active terminal's selection, else its last lines. */
  captureText(): string;
}

interface Session {
  id: string;
  mode: "pty" | "pipe";
  title: string;
  exited?: number | null;
}

interface Live {
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  line: string;
  urls: ReturnType<typeof createLocalUrlWatcher>;
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function themeFromSkin() {
  return {
    background: cssVar("--color-card", "#1e1e1e"),
    foreground: cssVar("--color-ink", "#e5e5e5"),
    cursor: cssVar("--color-accent", "#1084fe"),
    selectionBackground: "#3b82f655",
  };
}

export const TerminalPanel = forwardRef<TerminalHandle, {
  workspaceId: string;
  onSendToAster: (text: string) => void;
  /** Missing when this desktop build has no preview. */
  onOpenPreview?: (url: string) => void;
  onOutput?: (text: string) => void;
  onError: (message: string) => void;
}>(function TerminalPanel({ workspaceId, onSendToAster, onOpenPreview, onOutput, onError }, ref) {
  const bridge = window.ogb?.ide;
  const [sessions, setSessions] = useState<Session[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const live = useRef(new Map<string, Live>());
  const container = useRef<HTMLDivElement>(null);
  const onOutputRef = useRef(onOutput);
  onOutputRef.current = onOutput;
  const started = useRef(false);
  // the newest local address any terminal printed, until opened or dismissed
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const dismissed = useRef(new Set<string>());
  /** Bumped on every mount and unmount: a shell that finishes starting in an
   * older generation is closed again instead of leaking (StrictMode
   * remounts too). */
  const generation = useRef(0);

  const fitActive = useCallback(() => {
    if (!active) return;
    const entry = live.current.get(active);
    if (!entry || !entry.host.offsetParent) return;
    try {
      entry.fit.fit();
      bridge?.ptyResize(active, entry.term.cols, entry.term.rows);
    } catch { /* not laid out yet */ }
  }, [active, bridge]);

  const create = useCallback(async () => {
    if (!bridge || !container.current) return;
    const born = generation.current;
    const host = document.createElement("div");
    host.className = "absolute inset-0 px-2 pt-1";
    container.current.appendChild(host);
    const term = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 12.5,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: themeFromSkin(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((_event, uri) => { void window.ogb?.openExternal?.(uri); }));
    term.open(host);
    try { fit.fit(); } catch { /* hidden */ }
    let session: { id: string; mode: "pty" | "pipe"; shell: string };
    try {
      session = await bridge.ptyCreate({ workspaceId, cols: term.cols, rows: term.rows });
    } catch (error) {
      term.dispose();
      host.remove();
      onError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (born !== generation.current) {
      bridge.ptyKill(session.id);
      term.dispose();
      host.remove();
      return;
    }
    const entry: Live = { term, fit, host, line: "", urls: createLocalUrlWatcher() };
    live.current.set(session.id, entry);
    if (session.mode === "pipe") term.writeln("\x1b[2m[limited terminal: no TTY available — line input only]\x1b[0m");
    term.onData((data) => {
      if (session.mode === "pty") {
        bridge.ptyWrite(session.id, data);
        return;
      }
      // A piped shell does not echo: edit the line here, send it on Enter.
      for (const ch of data) {
        if (ch === "\r") {
          term.write("\r\n");
          bridge.ptyWrite(session.id, `${entry.line}\n`);
          entry.line = "";
        } else if (ch === "\u007f") {
          if (entry.line) {
            entry.line = entry.line.slice(0, -1);
            term.write("\b \b");
          }
        } else if (ch >= " ") {
          entry.line += ch;
          term.write(ch);
        }
      }
    });
    const title = session.shell.split(/[\\/]/).pop()?.replace(/\.exe$/i, "") || "terminal";
    setSessions((current) => [...current, { id: session.id, mode: session.mode, title }]);
    setActive(session.id);
  }, [bridge, workspaceId, onError]);

  // shell output and exits, routed to their terminal
  useEffect(() => {
    if (!bridge) return;
    const offData = bridge.onPtyData((id, data) => {
      const entry = live.current.get(id);
      if (!entry) return;
      entry.term.write(data);
      const url = entry.urls.push(data);
      if (url && !dismissed.current.has(url)) setServerUrl(url);
      onOutputRef.current?.(data);
    });
    const offExit = bridge.onPtyExit((id, code) => {
      const entry = live.current.get(id);
      entry?.term.writeln(`\r\n\x1b[2m[process exited${code === null ? "" : ` with code ${code}`}]\x1b[0m`);
      setSessions((current) => current.map((session) => (session.id === id ? { ...session, exited: code } : session)));
    });
    return () => { offData(); offExit(); };
  }, [bridge]);

  // First terminal when the panel first shows; all killed with the panel
  // (the workbench remounts it per workspace). Runs once: a changing
  // callback must never tear the shells down.
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    generation.current += 1;
    if (!started.current) {
      started.current = true;
      void createRef.current();
    }
    const map = live.current;
    const ide = window.ogb?.ide;
    return () => {
      for (const [id, entry] of map) {
        ide?.ptyKill(id);
        entry.term.dispose();
        entry.host.remove();
      }
      map.clear();
      started.current = false;
      generation.current += 1;
    };
  }, []);

  useEffect(() => {
    for (const [id, entry] of live.current) entry.host.style.visibility = id === active ? "visible" : "hidden";
    fitActive();
    live.current.get(active ?? "")?.term.focus();
  }, [active, sessions.length, fitActive]);

  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(() => fitActive());
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [fitActive]);

  const close = (id: string) => {
    bridge?.ptyKill(id);
    const entry = live.current.get(id);
    entry?.term.dispose();
    entry?.host.remove();
    live.current.delete(id);
    setSessions((current) => {
      const next = current.filter((session) => session.id !== id);
      if (active === id) setActive(next.at(-1)?.id ?? null);
      return next;
    });
  };

  const captureText = useCallback(() => {
    const entry = live.current.get(active ?? "");
    if (!entry) return "";
    const selected = entry.term.getSelection();
    if (selected.trim()) return selected;
    const buffer = entry.term.buffer.active;
    const lines: string[] = [];
    for (let i = Math.max(0, buffer.length - 200); i < buffer.length; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
    return terminalTail(lines.join("\n"));
  }, [active]);

  useImperativeHandle(ref, () => ({ captureText }), [captureText]);

  const dismissServer = (url: string) => {
    dismissed.current.add(url);
    setServerUrl(null);
  };

  if (!bridge) {
    return <div className="p-3 text-[12px] text-ink-tertiary">Terminals need the ASTER desktop app.</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-hairline/60 px-2">
        <span className="mr-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Terminal</span>
        {sessions.map((session) => (
          <div
            key={session.id}
            className={cn("group flex items-center gap-1 rounded px-2 py-0.5 text-[12px]", session.id === active ? "bg-raised text-ink" : "text-ink-secondary hover:bg-raised/60")}
          >
            <button type="button" onClick={() => setActive(session.id)} className={cn(session.exited !== undefined && "line-through opacity-60")}>
              {session.title}{session.mode === "pipe" ? " (limited)" : ""}
            </button>
            <button type="button" aria-label={`Close ${session.title}`} onClick={() => close(session.id)} className="opacity-60 hover:opacity-100">
              <X size={11} />
            </button>
          </div>
        ))}
        <button type="button" aria-label="New terminal" title="New terminal" onClick={() => void create()} className="rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink">
          <Plus size={13} />
        </button>
        <div className="flex-1" />
        {serverUrl && onOpenPreview && (
          <div className="flex min-w-0 items-center rounded bg-accent/10 text-[12px]">
            <button
              type="button"
              onClick={() => { onOpenPreview(serverUrl); dismissServer(serverUrl); }}
              title={t("ide.preview.openTitle", { address: previewLabel(serverUrl) })}
              className="flex min-w-0 items-center gap-1 rounded px-2 py-0.5 text-accent hover:bg-raised"
            >
              <Globe size={12} className="shrink-0" />
              <span className="shrink-0">{t("ide.preview.open")}</span>
              <span className="max-w-[160px] truncate text-ink-tertiary">{previewLabel(serverUrl)}</span>
            </button>
            <button type="button" aria-label={t("ide.preview.dismiss")} title={t("ide.preview.dismiss")} onClick={() => dismissServer(serverUrl)} className="rounded p-1 text-ink-tertiary hover:text-ink">
              <X size={11} />
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={() => onSendToAster(captureText())}
          disabled={!active}
          title="Send the selection, or the last lines, to the assistant"
          className="flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[12px] text-accent hover:bg-raised disabled:opacity-40"
        >
          <Sparkles size={12} /> Send to ASTER
        </button>
      </div>
      <div ref={container} className="relative min-h-0 flex-1 overflow-hidden" />
    </div>
  );
});
