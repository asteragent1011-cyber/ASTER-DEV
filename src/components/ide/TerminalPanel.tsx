// The bottom panel's terminals: xterm.js in the window, the shell in
// Electron's main process (electron/ide-pty.mjs), scoped to the workspace
// folder. "Send to ASTER" hands the selection — or the last screenful — to
// the assistant as terminal context. A dev server's local address offers
// "Open preview" (PreviewPane).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Globe, Plus, Sparkles, TerminalSquare, X } from "lucide-react";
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
  kind?: "shell" | "freebuff" | "freebuff-setup";
  exited?: number | null;
}

interface Live {
  term: Terminal;
  fit: FitAddon;
  host: HTMLDivElement;
  line: string;
  urls: ReturnType<typeof createLocalUrlWatcher>;
  kind?: "shell" | "freebuff" | "freebuff-setup";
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
  workspaceRoot?: string;
  onSendToAster: (text: string) => void;
  /** Missing when this desktop build has no preview. */
  onOpenPreview?: (url: string) => void;
  onOutput?: (text: string) => void;
  onError: (message: string) => void;
}>(function TerminalPanel({ workspaceId, workspaceRoot, onSendToAster, onOpenPreview, onOutput, onError }, ref) {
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
  const [freebuffOpen, setFreebuffOpen] = useState(false);
  const [freebuffLaunching, setFreebuffLaunching] = useState(false);
  const freebuffLaunchingRef = useRef(false);
  const freebuffSetupIds = useRef(new Set<string>());
  const earlyExitCodes = useRef(new Map<string, number | null>());
  const [freebuffStatus, setFreebuffStatus] = useState<
    | { loading: true }
    | {
        loading: false;
        installed: true;
        authenticated: boolean;
        platformSupported: boolean;
        platformTarget: string;
        npm: { available: true; displayPath: string } | { available: false; reason: string; downloadUrl: string };
        displayPath: string;
      }
    | {
        loading: false;
        installed: false;
        authenticated: false;
        platformSupported: boolean;
        platformTarget: string;
        npm: { available: true; displayPath: string } | { available: false; reason: string; downloadUrl: string };
        reason: string;
        installCommand: string;
      }
    | { loading: false; error: string }
  >({ loading: true });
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

  const openFreebuffDialog = useCallback(async () => {
    setFreebuffOpen(true);
    if (!bridge?.freebuffStatus) {
      setFreebuffStatus({ loading: false, error: "Freebuff terminal integration requires an updated ASTER desktop build." });
      return;
    }
    setFreebuffStatus({ loading: true });
    try {
      const status = await bridge.freebuffStatus();
      setFreebuffStatus({ loading: false, ...status });
    } catch (error) {
      setFreebuffStatus({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }, [bridge]);

  const createFreebuff = useCallback(async (action: "run" | "login" | "install") => {
    if (!bridge?.freebuffCreate || !container.current || freebuffLaunchingRef.current) return;
    freebuffLaunchingRef.current = true;
    setFreebuffLaunching(true);
    setFreebuffOpen(false);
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
    let session: { id: string; mode: "pty" | "pipe"; shell: string; title: string };
    try {
      session = await bridge.freebuffCreate({
        action,
        ...(action === "run" ? { workspaceId } : {}),
        cols: term.cols,
        rows: term.rows,
      });
    } catch (error) {
      term.dispose();
      host.remove();
      freebuffLaunchingRef.current = false;
      setFreebuffLaunching(false);
      onError(error instanceof Error ? error.message : String(error));
      return;
    }
    freebuffLaunchingRef.current = false;
    setFreebuffLaunching(false);
    if (born !== generation.current) {
      bridge.ptyKill(session.id);
      term.dispose();
      host.remove();
      return;
    }
    const kind = action === "install" ? "freebuff-setup" : "freebuff";
    const entry: Live = { term, fit, host, line: "", urls: createLocalUrlWatcher(), kind };
    live.current.set(session.id, entry);
    term.onData((data) => {
      bridge.ptyWrite(session.id, data);
    });
    const earlyCode = earlyExitCodes.current.get(session.id);
    earlyExitCodes.current.delete(session.id);
    if (earlyCode !== undefined) {
      term.writeln(`\r\n\x1b[2m[process exited${earlyCode === null ? "" : ` with code ${earlyCode}`}]\x1b[0m`);
      setSessions((current) => [...current, { id: session.id, mode: session.mode, title: session.title, kind, exited: earlyCode }]);
      setActive(session.id);
      if (kind === "freebuff-setup" && earlyCode === 0) void openFreebuffDialog();
      return;
    }
    if (kind === "freebuff-setup") freebuffSetupIds.current.add(session.id);
    setSessions((current) => [...current, { id: session.id, mode: session.mode, title: session.title, kind }]);
    setActive(session.id);
  }, [bridge, workspaceId, onError, openFreebuffDialog]);

  // shell output and exits, routed to their terminal
  useEffect(() => {
    if (!bridge) return;
    const offData = bridge.onPtyData((id, data) => {
      const entry = live.current.get(id);
      if (!entry) return;
      entry.term.write(data);
      if (entry.kind === "freebuff" || entry.kind === "freebuff-setup") return;
      const url = entry.urls.push(data);
      if (url && !dismissed.current.has(url)) setServerUrl(url);
      onOutputRef.current?.(data);
    });
    const offExit = bridge.onPtyExit((id, code) => {
      const entry = live.current.get(id);
      if (!entry) {
        earlyExitCodes.current.set(id, code);
        if (earlyExitCodes.current.size > 32) {
          const oldest = earlyExitCodes.current.keys().next().value;
          if (oldest !== undefined) earlyExitCodes.current.delete(oldest);
        }
        return;
      }
      entry.term.writeln(`\r\n\x1b[2m[process exited${code === null ? "" : ` with code ${code}`}]\x1b[0m`);
      const wasSetup = freebuffSetupIds.current.delete(id);
      setSessions((current) => current.map((session) => (session.id === id ? { ...session, exited: code } : session)));
      if (wasSetup && code === 0) void openFreebuffDialog();
    });
    return () => { offData(); offExit(); };
  }, [bridge, openFreebuffDialog]);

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
    freebuffSetupIds.current.delete(id);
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

  const activeSession = sessions.find((session) => session.id === active) ?? null;
  const activeIsFreebuff = activeSession?.kind === "freebuff" || activeSession?.kind === "freebuff-setup";

  const captureText = useCallback(() => {
    if (activeIsFreebuff) return "";
    const entry = live.current.get(active ?? "");
    if (!entry) return "";
    const selected = entry.term.getSelection();
    if (selected.trim()) return selected;
    const buffer = entry.term.buffer.active;
    const lines: string[] = [];
    for (let i = Math.max(0, buffer.length - 200); i < buffer.length; i++) lines.push(buffer.getLine(i)?.translateToString(true) ?? "");
    return terminalTail(lines.join("\n"));
  }, [active, activeIsFreebuff]);

  useImperativeHandle(ref, () => ({ captureText }), [captureText]);

  useEffect(() => {
    if (!freebuffOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFreebuffOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [freebuffOpen]);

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
        {bridge.freebuffCreate && (
          <button
            type="button"
            onClick={() => void openFreebuffDialog()}
            title="Launch official Freebuff CLI in a dedicated interactive terminal"
            className="ml-1 flex shrink-0 items-center gap-1 rounded border border-hairline/70 px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-raised hover:text-ink"
          >
            <TerminalSquare size={12} /> Freebuff
          </button>
        )}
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
          disabled={!active || activeIsFreebuff}
          title={activeIsFreebuff ? "Disabled on Freebuff tabs to avoid forwarding external terminal output to another provider" : "Send the selection, or the last lines, to the assistant"}
          className="flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[12px] text-accent hover:bg-raised disabled:opacity-40"
        >
          <Sparkles size={12} /> Send to ASTER
        </button>
      </div>
      <div ref={container} className="relative min-h-0 flex-1 overflow-hidden">
        {freebuffOpen && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40 p-3">
            <div role="dialog" aria-modal="true" aria-label="Launch Freebuff CLI" className="w-full max-w-md rounded-lg border border-hairline bg-card p-4 text-[12px] text-ink shadow-xl">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold">
                  <TerminalSquare size={14} className="text-accent" />
                  <span>Freebuff CLI (Interactive Terminal)</span>
                </div>
                <button type="button" aria-label="Close Freebuff dialog" onClick={() => setFreebuffOpen(false)} className="rounded p-1 text-ink-tertiary hover:bg-raised hover:text-ink">
                  <X size={13} />
                </button>
              </div>
              {freebuffStatus.loading ? (
                <p className="text-ink-secondary">Checking Freebuff CLI status…</p>
              ) : "error" in freebuffStatus ? (
                <p className="text-danger">{freebuffStatus.error}</p>
              ) : !freebuffStatus.installed ? (
                <div className="space-y-2.5">
                  {!freebuffStatus.platformSupported ? (
                    <p className="text-danger">Freebuff CLI is not officially supported on {freebuffStatus.platformTarget}.</p>
                  ) : !freebuffStatus.npm.available ? (() => {
                    const missingNpm = freebuffStatus.npm;
                    return (
                      <>
                        <p className="text-ink-secondary">{missingNpm.reason}</p>
                        <div className="flex flex-wrap justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setFreebuffOpen(false)}
                            className="rounded border border-hairline px-3 py-1 text-ink-secondary hover:bg-raised hover:text-ink"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void openFreebuffDialog()}
                            className="rounded border border-hairline px-3 py-1 text-ink hover:bg-raised"
                          >
                            Check again
                          </button>
                          <button
                            type="button"
                            onClick={() => void window.ogb?.openExternal?.(missingNpm.downloadUrl)}
                            className="rounded bg-accent px-3 py-1 font-medium text-white hover:opacity-90"
                          >
                            Download Node.js
                          </button>
                        </div>
                      </>
                    );
                  })() : (
                    <>
                      <p className="text-ink-secondary">
                        Install the official free, ad-supported Freebuff CLI in a visible setup terminal (no admin/sudo or paid account required):
                      </p>
                      <pre className="rounded border border-hairline bg-app px-2.5 py-2 font-mono text-[11px]">{freebuffStatus.installCommand}</pre>
                      <div className="text-[11px] text-ink-tertiary">Using npm: {freebuffStatus.npm.displayPath}</div>
                      <div className="flex flex-wrap justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setFreebuffOpen(false)}
                          className="rounded border border-hairline px-3 py-1 text-ink-secondary hover:bg-raised hover:text-ink"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void openFreebuffDialog()}
                          className="rounded border border-hairline px-3 py-1 text-ink hover:bg-raised"
                        >
                          Check again
                        </button>
                        <button
                          type="button"
                          disabled={freebuffLaunching}
                          onClick={() => void createFreebuff("install")}
                          className="rounded bg-accent px-3 py-1 font-medium text-white hover:opacity-90 disabled:opacity-40"
                        >
                          Install Freebuff
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="space-y-1 text-ink-secondary">
                    <div><span className="font-medium text-ink">CLI:</span> {freebuffStatus.displayPath}</div>
                    <div><span className="font-medium text-ink">Account:</span> {freebuffStatus.authenticated ? "Saved session found (validated on launch)" : "Not signed in"}</div>
                    {workspaceRoot && (
                      <div className="break-all"><span className="font-medium text-ink">Workspace:</span> {workspaceRoot}</div>
                    )}
                  </div>
                  <div className="rounded border border-hairline/80 bg-app px-2.5 py-2 text-[11px] leading-relaxed text-ink-secondary">
                    <strong className="text-ink">Privacy notice:</strong> Freebuff runs its unmodified official CLI in a visible terminal with ads. Its free tier collects limited usage data for advertising and AI training — avoid opening private or confidential repositories.{" "}
                    <button
                      type="button"
                      onClick={() => void window.ogb?.openExternal?.("https://freebuff.com/privacy-policy")}
                      className="text-accent underline hover:opacity-80"
                    >
                      Privacy policy
                    </button>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setFreebuffOpen(false)}
                      className="rounded border border-hairline px-3 py-1 text-ink-secondary hover:bg-raised hover:text-ink"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={freebuffLaunching}
                      onClick={() => void createFreebuff("login")}
                      className="rounded border border-hairline px-3 py-1 text-ink hover:bg-raised disabled:opacity-40"
                    >
                      {freebuffStatus.authenticated ? "Re-authenticate" : "Sign in (freebuff login)"}
                    </button>
                    <button
                      type="button"
                      disabled={freebuffLaunching}
                      onClick={() => void createFreebuff("run")}
                      className="rounded bg-accent px-3 py-1 font-medium text-white hover:opacity-90 disabled:opacity-40"
                    >
                      Open Freebuff
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
