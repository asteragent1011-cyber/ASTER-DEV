// ASTER IDE: a VS Code–style workbench whose assistant is a real ASTER bot
// task or room working in the open folder. Loaded lazily (App.tsx) so
// Monaco and xterm never weigh on the chat. Files, search and git go
// through /api/ide (desktop-owner only); turns go through the ordinary send
// routes with the editor's context attached; terminals live in Electron's
// main process.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Bot as BotIcon, Brain, CalendarClock, Files, FolderOpen, GitBranch, History, Loader2, PanelBottom, PanelRight, Plug, Search, Trash2, X } from "lucide-react";

import { useStore } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ideApi, type ChangeBatch, type GitStatus, type IdeWorkspace } from "@/lib/ide/api";
import { PROJECT_MEMORY_FILES, captureEditorContext, fitPanes, gitDecorations, isIdeWindow, parentOf, shortcutLabel } from "@/lib/ide/workbench";
import { announceOpenWorkspace, useCheckpointRequests, type CheckpointRequest } from "@/lib/ide/open-workspace";
import { timelineRevision } from "@/lib/ide/timeline";
import { isProjectPath, parseMemoryDocPath } from "@/lib/ide/documents";
import { relativeTime } from "@/lib/memory";
import { useDesktopCapabilities } from "@/components/DesktopCapabilities";
import type { TimelineEntry } from "../../../shared/ide/checkpoints";
import { applySkinTheme, setupMonaco } from "./monaco-setup";
import { EditorArea, type EditorCallbacks } from "./EditorArea";
import { errorText, useDocuments } from "./useDocuments";
import { ExplorerPanel, type ExplorerHandle } from "./ExplorerPanel";
import { SearchPanel } from "./SearchPanel";
import { ScmPanel } from "./ScmPanel";
import { CheckpointsPanel } from "./CheckpointsPanel";
import { MemoryPanel } from "./MemoryPanel";
import { RoutinesPanel } from "./RoutinesPanel";
import { ToolsPanel } from "./ToolsPanel";
import { QuickOpen } from "./QuickOpen";
import { TerminalPanel, type TerminalHandle } from "./TerminalPanel";
import { AssistantPane, type AssistantTarget } from "./AssistantPane";
import { StatusBar } from "./StatusBar";
import { AskPopover, type AskRequest } from "./AskPopover";
import { IdeComposerProvider, useComposerAttach, type IdeComposerBridge } from "./IdeComposerContext";
import { PreviewPane } from "./PreviewPane";

const LAST_WORKSPACE = "aster.ide.workspace";
const LAYOUT = "aster.ide.layout";

type Panel = "explorer" | "search" | "scm" | "checkpoints" | "memory" | "routines" | "tools";

/** The strip along the window's top edge. In the IDE's own window it is
 * the title bar: it drags the window and clears the macOS traffic lights
 * or the Windows caption buttons; in the app's Code view it is a plain bar. */
function useTitleBar(): { className: string; noDrag?: CSSProperties } {
  const { capabilities } = useDesktopCapabilities();
  if (!isIdeWindow()) return { className: "h-9 px-3" };
  const mac = capabilities.windowChrome === "mac-inset";
  const win = capabilities.windowChrome === "win-caption";
  return {
    className: cn("h-11 window-drag", mac ? "pl-[86px] pr-3" : win ? "pl-3 pr-[148px]" : "px-3"),
    noDrag: mac || win ? ({ WebkitAppRegion: "no-drag" } as CSSProperties) : undefined,
  };
}

export default function IdeWorkbench() {
  const titleBar = useTitleBar();
  const [workspaces, setWorkspaces] = useState<IdeWorkspace[] | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(() => localStorage.getItem(LAST_WORKSPACE));
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  const refresh = useCallback(() => ideApi.list().then(setWorkspaces).catch((e) => setError(errorText(e))), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const workspace = workspaces?.find((candidate) => candidate.id === workspaceId) ?? null;
  useEffect(() => {
    if (workspaces) announceOpenWorkspace(workspace && { id: workspace.id, root: workspace.root });
  }, [workspaces, workspace]);
  const choose = (id: string | null) => {
    setWorkspaceId(id);
    if (id) localStorage.setItem(LAST_WORKSPACE, id);
    else localStorage.removeItem(LAST_WORKSPACE);
  };

  const openFolder = async () => {
    const root = await window.ogb?.pickFolder?.(workspace?.root);
    if (!root) return;
    setOpening(true);
    setError(null);
    try {
      const opened = await ideApi.open(root);
      setWorkspaces((current) => [opened, ...(current ?? []).filter((item) => item.id !== opened.id)]);
      choose(opened.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setOpening(false);
    }
  };

  if (!window.ogb?.ide || window.ogb?.remoteClient?.active === true) {
    return (
      <main className="flex h-full min-w-0 flex-1 items-center justify-center bg-app p-6 text-center text-[13px] text-ink-secondary">
        The ASTER IDE works in the desktop app on this computer.
      </main>
    );
  }

  if (!workspace) {
    return (
      <main className="relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-4 bg-app p-6">
        {isIdeWindow() && <div aria-hidden className={cn("absolute inset-x-0 top-0", titleBar.className)} />}
        <div className="text-center">
          <h1 className="text-[20px] font-semibold text-ink">ASTER IDE</h1>
          <p className="mt-1 max-w-md text-[13px] text-ink-secondary">Open a project folder. A blob or a room works in it with you: same approvals, checkpoints and memory as in chat.</p>
        </div>
        <button type="button" onClick={() => void openFolder()} disabled={opening} className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-accent-ink disabled:opacity-60">
          {opening ? <Loader2 size={14} className="animate-spin" /> : <FolderOpen size={14} />} Open folder…
        </button>
        {error && <p role="alert" className="max-w-md text-center text-[12px] text-red-400">{error}</p>}
        {workspaces === null ? <Loader2 size={14} className="animate-spin text-ink-tertiary" /> : workspaces.length > 0 && (
          <div className="w-[420px] max-w-full">
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">Recent</div>
            {workspaces.map((item) => (
              <div key={item.id} className="group flex items-center gap-2 rounded px-2 py-1.5 hover:bg-raised/60">
                <button type="button" onClick={() => choose(item.id)} className="min-w-0 flex-1 text-left">
                  <div className="truncate text-[13px] text-ink">{item.name}</div>
                  <div className="truncate text-[11px] text-ink-tertiary">{item.root}</div>
                </button>
                <button
                  type="button"
                  aria-label={`Forget ${item.name}`}
                  title="Forget (the folder stays on disk)"
                  onClick={() => void ideApi.forget(item.id).then(refresh)}
                  className="rounded p-1 text-ink-tertiary opacity-0 hover:text-ink group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </main>
    );
  }

  return (
    <Workbench
      key={workspace.id}
      workspace={workspace}
      onWorkspace={(next) => setWorkspaces((current) => (current ?? []).map((item) => (item.id === next.id ? next : item)))}
      onSwitchFolder={() => void openFolder()}
      onCloseFolder={() => choose(null)}
      titleBar={titleBar}
    />
  );
}

async function presentMemoryFiles(workspaceId: string): Promise<string[]> {
  const found = await Promise.all(PROJECT_MEMORY_FILES.map((path) => ideApi.read(workspaceId, path).then(() => path, () => null)));
  return found.filter((path) => path !== null);
}

function readLayout(): { side: number; ai: number; terminal: number } {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAYOUT) ?? "{}") as Partial<{ side: number; ai: number; terminal: number }>;
    return { side: parsed.side ?? 260, ai: parsed.ai ?? 420, terminal: parsed.terminal ?? 240 };
  } catch {
    return { side: 260, ai: 420, terminal: 240 };
  }
}

function Workbench({ workspace, onWorkspace, onSwitchFolder, onCloseFolder, titleBar }: {
  titleBar: { className: string; noDrag?: CSSProperties };
  workspace: IdeWorkspace;
  onWorkspace: (workspace: IdeWorkspace) => void;
  onSwitchFolder: () => void;
  onCloseFolder: () => void;
}) {
  const { state, dispatch } = useStore();
  const monaco = useMemo(() => setupMonaco(), []);
  const [theme, setTheme] = useState(() => applySkinTheme(monaco));
  const [panel, setPanel] = useState<Panel>("explorer");
  const [sideOpen, setSideOpen] = useState(true);
  const [aiOpen, setAiOpen] = useState(true);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [layout, setLayout] = useState(readLayout);
  // The row's width decides which panes dock and which fold (fitPanes).
  const rowRef = useRef<HTMLDivElement>(null);
  const [rowWidth, setRowWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setRowWidth(Math.round(entry.contentRect.width)); });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  const fit = fitPanes({ width: rowWidth, side: layout.side, ai: layout.ai, sideOpen, aiOpen });
  const [cursor, setCursor] = useState<{ line: number; column: number } | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [files, setFiles] = useState<{ list: string[]; loading: boolean } | null>(null);
  const [memoryFiles, setMemoryFiles] = useState<string[]>([]);
  const [ask, setAsk] = useState<(AskRequest & { terminal?: string; selection?: { path: string; startLine: number; endLine: number; text: string } }) | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [searchFocus, setSearchFocus] = useState(0);
  const selectionRef = useRef<{ startLine: number; endLine: number; text: string } | null>(null);
  const explorer = useRef<ExplorerHandle>(null);
  const terminal = useRef<TerminalHandle>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const { provideAttach, attachFiles } = useComposerAttach();
  const root = workspace.root;
  const id = workspace.id;

  const showError = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((current) => (current === text ? null : current)), 6000);
  }, []);

  // ── skin → Monaco theme ────────────────────────────────────────────
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(applySkinTheme(monaco)));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-skin", "data-theme"] });
    return () => observer.disconnect();
  }, [monaco]);

  useEffect(() => { localStorage.setItem(LAYOUT, JSON.stringify(layout)); }, [layout]);

  const documents = useDocuments({ monaco, workspaceId: id, initialPaths: workspace.openTabs ?? [], onError: showError });
  const { tabs, active, activeKey, openFile, openDiff, save, saveAllClean, syncWithDisk, syncMemory } = documents;

  // A folded side panel opens over the editor from its activity icon, and
  // folds again once a file opens or the editor is clicked.
  const [peekOver, setPeekOver] = useState<{ tab: string | null } | null>(null);
  const peek = peekOver !== null && peekOver.tab === activeKey;
  const setPeek = (open: boolean) => setPeekOver(open ? { tab: activeKey } : null);
  const sideShown = fit.side === "dock" || (fit.side === "folded" && peek);

  // ── what changed on disk (bots, terminals, other editors) ──────────
  const gitTimer = useRef<number | undefined>(undefined);
  const refreshGit = useCallback(() => {
    window.clearTimeout(gitTimer.current);
    gitTimer.current = window.setTimeout(() => { void ideApi.gitStatus(id).then(setGit).catch(() => {}); }, 300);
  }, [id]);

  const checkMemoryFiles = useCallback(() => presentMemoryFiles(id).then(setMemoryFiles), [id]);

  useEffect(() => {
    refreshGit();
    void presentMemoryFiles(id).then(setMemoryFiles);
    return () => window.clearTimeout(gitTimer.current);
  }, [refreshGit, id]);

  const onDiskChange = useCallback(async (batch: ChangeBatch) => {
    explorer.current?.refresh(batch.all ? "all" : batch.paths ?? []);
    refreshGit();
    setFiles(null);
    if (batch.all || (batch.paths ?? []).some((path) => (PROJECT_MEMORY_FILES as readonly string[]).includes(path) || path === ".aster")) void checkMemoryFiles();
    await syncWithDisk(batch);
  }, [refreshGit, checkMemoryFiles, syncWithDisk]);

  const onDiskChangeRef = useRef(onDiskChange);
  useEffect(() => { onDiskChangeRef.current = onDiskChange; }, [onDiskChange]);
  useEffect(() => {
    const source = new EventSource(ideApi.eventsUrl(id));
    source.addEventListener("change", (event) => {
      try {
        void onDiskChangeRef.current(JSON.parse((event as MessageEvent<string>).data) as ChangeBatch);
      } catch { /* malformed hint: ignore */ }
    });
    return () => source.close();
  }, [id]);

  // ── quick open ─────────────────────────────────────────────────────
  const openQuick = useCallback(() => {
    setQuickOpen(true);
    setFiles((current) => {
      if (current) return current;
      ideApi.files(id).then((result) => setFiles({ list: result.files, loading: false })).catch((error) => { setFiles({ list: [], loading: false }); showError(errorText(error)); });
      return { list: [], loading: true };
    });
  }, [id, showError]);

  // ── assistant ──────────────────────────────────────────────────────
  const assistant = workspace.assistant;
  const bot = assistant?.kind === "bot" ? state.bots.find((candidate) => candidate.id === assistant.id) : undefined;
  const group = assistant?.kind === "room" ? state.groups.find((candidate) => candidate.id === assistant.id) : undefined;
  const targetName = bot?.name ?? group?.name ?? null;
  const askLabel = bot ? `Ask ${bot.name}` : group ? `Send to ${group.name}` : "Ask ASTER";
  const activePath = active?.path;
  // what the assistant is told is open: files of the folder only
  const contextPath = activePath && isProjectPath(activePath) ? activePath : undefined;
  const language = active?.model?.getLanguageId();

  const snapshot = useCallback((extra: { selection?: { path: string; startLine: number; endLine: number; text: string }; terminal?: string } = {}) => {
    return captureEditorContext({
      root,
      name: workspace.name,
      ...(contextPath ? { activeFile: contextPath } : {}),
      ...(cursor && contextPath ? { cursor } : {}),
      openTabs: tabs.filter((tab) => tab.kind === "file" && isProjectPath(tab.path)).map((tab) => tab.path),
      memoryFiles,
      ...(extra.selection ? { selection: { ...extra.selection, ...(language ? { language } : {}) } } : {}),
      ...(extra.terminal ? { terminal: extra.terminal } : {}),
    });
  }, [root, workspace.name, contextPath, cursor, memoryFiles, tabs, language]);

  // The assistant pane's own composer: every send carries the editor's
  // state (and saves clean edits first, so the turn's checkpoint and the
  // bot both see what is on screen).
  const composerBridge = useMemo<IdeComposerBridge>(() => ({
    capture() {
      void saveAllClean();
      const selection = selectionRef.current && contextPath ? { path: contextPath, ...selectionRef.current } : undefined;
      return snapshot(selection ? { selection } : {});
    },
    provideAttach,
    openAt: ({ path, line }) => void openFile(path, line ? { line, column: 1, length: 0 } : undefined),
  }), [saveAllClean, snapshot, contextPath, provideAttach, openFile]);

  const bind = useCallback(async (target: AssistantTarget) => {
    try {
      const chosen = target === "devTeam" ? { kind: "room" as const, id: await ideApi.createDevTeam(root) } : target;
      onWorkspace(await ideApi.bind(id, chosen));
    } catch (error) {
      showError(errorText(error));
    }
  }, [id, root, onWorkspace, showError]);

  const unbind = useCallback(() => {
    void ideApi.unbind(id).then(onWorkspace).catch((error) => showError(errorText(error)));
  }, [id, onWorkspace, showError]);

  const submitAsk = async (text: string) => {
    const request = ask;
    setAsk(null);
    if (!request || !assistant || !targetName) return;
    await saveAllClean();
    const ide = snapshot({ ...(request.selection ? { selection: request.selection } : {}), ...(request.terminal ? { terminal: request.terminal } : {}) });
    const sendId = crypto.randomUUID();
    if (assistant.kind === "bot") dispatch({ type: "send", botId: assistant.id, text, threadId: assistant.threadId, sendId, ide });
    else dispatch({ type: "sendGroup", groupId: assistant.id, text, threadId: assistant.threadId, sendId, ide });
    setAiOpen(true);
  };

  const needAssistant = () => {
    setAiOpen(true);
    showError("Pick who works on this project first (assistant pane).");
  };

  const askAboutSelection = () => {
    const selection = selectionRef.current;
    if (!selection || !contextPath) return;
    if (!targetName) return needAssistant();
    setAsk({ kind: "selection", label: `${contextPath}:${selection.startLine}-${selection.endLine}`, defaultText: "", targetName, selection: { path: contextPath, ...selection } });
  };

  const sendTerminal = (text: string) => {
    if (!targetName) return needAssistant();
    if (!text.trim()) return showError("The terminal has no output to send yet.");
    const first = text.trim().split("\n").find((line) => line.trim()) ?? "terminal output";
    setAsk({ kind: "terminal", label: first.slice(0, 120), defaultText: "This failed in the terminal. Find the cause and fix it.", targetName, terminal: text });
  };

  const attachScreenshot = (file: File) => {
    if (!targetName) return needAssistant();
    attachFiles([file]);
    setAiOpen(true);
  };

  const openCheckpointDiff = useCallback((path: string, entry: TimelineEntry) => {
    void openDiff(path, { kind: "checkpoint", hash: entry.hash, label: `Checkpoint · ${relativeTime(entry.at)}` });
  }, [openDiff]);
  const [checkpointFocus, setCheckpointFocus] = useState<CheckpointRequest | null>(null);
  useCheckpointRequests(root, (request) => {
    setSideOpen(true);
    setPanel("checkpoints");
    if (fit.side === "folded") setPeek(true);
    setCheckpointFocus(request);
  });

  const revision = timelineRevision(Boolean(bot?.busy ?? group?.busyBotId), bot?.messages ?? group?.messages ?? []);
  const members = bot ? [bot] : (group?.memberIds ?? []).flatMap((memberId) => state.bots.find((candidate) => candidate.id === memberId) ?? []);
  // a bot writes to its memory during its turns: open pages follow
  useEffect(() => { void syncMemory(); }, [revision, syncMemory]);
  const bots = state.bots;
  const displayPath = useCallback((path: string) => {
    const memory = parseMemoryDocPath(path);
    return memory ? `${bots.find((candidate) => candidate.id === memory.botId)?.name ?? "Removed blob"}'s memory/${memory.path.replace(/^memory\//, "")}` : path;
  }, [bots]);

  // saving a merge means "this replaces the version on the left"
  const merging = active?.diff?.editable === true;
  const [memorySaves, setMemorySaves] = useState(0);
  const saveActive = useCallback(async () => {
    if (!activePath) return;
    const saved = await save(activePath, { overwrite: merging });
    if (saved && !isProjectPath(activePath)) setMemorySaves((count) => count + 1);
  }, [activePath, save, merging]);

  // ── keyboard ───────────────────────────────────────────────────────
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  const onKey = (event: KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey;
    if (event.ctrlKey && event.key === "`") { event.preventDefault(); setTerminalOpen((open) => !open); return; }
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "p" && !event.shiftKey) { event.preventDefault(); openQuick(); }
    else if (key === "f" && event.shiftKey) { event.preventDefault(); setSideOpen(true); setPanel("search"); setSearchFocus((n) => n + 1); }
    else if (key === "b" && !event.shiftKey) { event.preventDefault(); setSideOpen((open) => !open); }
    else if (key === "s" && activePath && (active?.kind === "file" || merging)) { event.preventDefault(); void saveActive(); }
  };
  useEffect(() => { keyHandler.current = onKey; });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const callbacks = useMemo<EditorCallbacks>(() => ({
    onSave: () => void saveActive(),
    onQuickOpen: openQuick,
    onCursor: setCursor,
    onSelection: (selection) => {
      selectionRef.current = selection;
      setHasSelection(Boolean(selection?.text.trim()));
    },
  }), [saveActive, openQuick]);

  const decorations = useMemo(() => gitDecorations(git?.files ?? []), [git]);

  // ── layout ─────────────────────────────────────────────────────────
  const drag = (axis: "side" | "ai" | "terminal") => (event: React.PointerEvent) => {
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, ...layout };
    const move = (e: PointerEvent) => {
      setLayout((current) => {
        if (axis === "side") return { ...current, side: Math.min(600, Math.max(160, start.side + e.clientX - start.x)) };
        if (axis === "ai") return { ...current, ai: Math.min(900, Math.max(300, start.ai - (e.clientX - start.x))) };
        return { ...current, terminal: Math.min(700, Math.max(100, start.terminal - (e.clientY - start.y))) };
      });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const activity: Array<{ id: Panel; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: "explorer", label: "Explorer", icon: <Files size={20} /> },
    { id: "search", label: `Search (${shortcutLabel("F", { shift: true })})`, icon: <Search size={20} /> },
    { id: "scm", label: "Source control", icon: <GitBranch size={20} />, badge: git?.files.length || undefined },
    { id: "checkpoints", label: "Checkpoints", icon: <History size={20} /> },
    { id: "memory", label: "Memory", icon: <Brain size={20} /> },
    { id: "routines", label: t("ide.routines.title"), icon: <CalendarClock size={20} /> },
    { id: "tools", label: t("ide.tools.title"), icon: <Plug size={20} /> },
  ];

  return (
    <IdeComposerProvider value={composerBridge}>
      <main className="relative flex h-full min-w-0 flex-1 flex-col bg-app" data-testid="ide-workbench">
        <div className={cn("flex shrink-0 items-center gap-2 border-b border-hairline/60 text-[12px]", titleBar.className)}>
          <FolderOpen size={14} className="text-ink-secondary" />
          <span className="font-medium text-ink">{workspace.name}</span>
          <span className="min-w-0 truncate text-ink-tertiary" title={root}>{parentOf(root)}</span>
          <div className="flex-1" />
          <div className="flex items-center gap-2" style={titleBar.noDrag}>
          <button type="button" onClick={onSwitchFolder} aria-label="Open folder…" title="Open folder…" className="flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-0.5 text-ink-secondary hover:bg-raised hover:text-ink">
            {rowWidth < 720 ? <FolderOpen size={15} /> : "Open folder…"}
          </button>
          <button type="button" aria-label="Toggle terminal" aria-pressed={terminalOpen} title="Terminal (Ctrl+`)" onClick={() => setTerminalOpen((open) => !open)} className={cn("rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink", terminalOpen && "text-ink")}><PanelBottom size={15} /></button>
          <button type="button" aria-label="Toggle assistant" aria-pressed={aiOpen} title="Assistant" onClick={() => setAiOpen((open) => !open)} className={cn("rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink", aiOpen && "text-ink")}><PanelRight size={15} /></button>
          <button type="button" aria-label="Close folder" title="Close folder" onClick={onCloseFolder} className="rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink"><X size={15} /></button>
          </div>
        </div>

        <div ref={rowRef} className="relative flex min-h-0 flex-1">
          <nav aria-label="IDE views" className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-hairline/60 py-2">
            {activity.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                title={item.label}
                aria-pressed={sideShown && panel === item.id}
                onClick={() => {
                  if (fit.side === "folded") {
                    // Folded for lack of room: the icon peeks the panel over the editor.
                    setPeek(!(peek && panel === item.id));
                    setPanel(item.id);
                    if (item.id === "search") setSearchFocus((n) => n + 1);
                  } else if (sideOpen && panel === item.id) setSideOpen(false);
                  else { setSideOpen(true); setPanel(item.id); if (item.id === "search") setSearchFocus((n) => n + 1); }
                }}
                className={cn("relative flex size-10 items-center justify-center rounded-lg text-ink-tertiary hover:text-ink", sideShown && panel === item.id && "text-ink before:absolute before:left-[-4px] before:top-2 before:h-6 before:w-0.5 before:rounded before:bg-accent")}
              >
                {item.icon}
                {item.badge ? <span className="absolute right-1 top-1 rounded-full bg-accent px-1 text-[9px] leading-[14px] text-accent-ink">{item.badge > 99 ? "99+" : item.badge}</span> : null}
              </button>
            ))}
            <div className="flex-1" />
            <button
              type="button"
              aria-label="Assistant"
              title={targetName ? `Assistant: ${targetName}` : "Pick a blob or room"}
              onClick={() => setAiOpen((open) => !open)}
              className={cn("flex size-10 items-center justify-center rounded-lg text-ink-tertiary hover:text-ink", aiOpen && "text-ink")}
            >
              <BotIcon size={20} />
            </button>
          </nav>

          {sideShown && (
            <>
              <aside
                className={cn("min-h-0 shrink-0 bg-app", fit.side === "folded" && "absolute bottom-0 left-12 top-0 z-30 border-r border-hairline/60 shadow-2xl")}
                style={{ width: fit.sideWidth }}
              >
                {panel === "explorer" && (
                  <ExplorerPanel workspaceId={id} workspaceName={workspace.name} activePath={activePath} decorations={decorations} onOpen={(path) => void openFile(path)} onError={showError} handleRef={explorer} />
                )}
                {panel === "search" && (
                  <SearchPanel workspaceId={id} focusNonce={searchFocus} onOpen={(path, line, column, length) => void openFile(path, { line, column, length })} />
                )}
                {panel === "scm" && <ScmPanel status={git} onOpenDiff={(path) => void openDiff(path, { kind: "head" })} onRefresh={refreshGit} />}
                {panel === "checkpoints" && (
                  <CheckpointsPanel
                    workspace={workspace}
                    revision={revision}
                    focus={checkpointFocus}
                    onOpenDiff={openCheckpointDiff}
                    onError={showError}
                  />
                )}
                {panel === "memory" && (
                  <MemoryPanel
                    workspaceId={id}
                    present={memoryFiles}
                    bots={members}
                    revision={`${revision}:${memorySaves}`}
                    onOpen={(path) => void openFile(path)}
                    onProjectFilesChanged={() => void checkMemoryFiles()}
                    onReverted={(path) => void syncWithDisk({ paths: [path] })}
                    onError={showError}
                  />
                )}
                {panel === "routines" && <RoutinesPanel workspace={workspace} onError={showError} />}
                {panel === "tools" && <ToolsPanel bots={members} />}
              </aside>
              {fit.side === "dock" && <div role="separator" aria-orientation="vertical" onPointerDown={drag("side")} className="w-1 shrink-0 cursor-col-resize bg-hairline/30 hover:bg-accent/50" />}
            </>
          )}

          <section className="flex min-h-0 min-w-0 flex-1 flex-col" onPointerDown={() => { if (peek) setPeek(false); }}>
            <div className="flex min-h-0 flex-1">
              <div className="relative min-h-0 min-w-0 flex-1">
                <EditorArea
                  monaco={monaco}
                  theme={theme}
                  tabs={tabs}
                  activeKey={activeKey}
                  callbacks={callbacks}
                  reveal={documents.reveal}
                  askLabel={askLabel}
                  hasSelection={hasSelection && contextPath !== undefined}
                  displayPath={displayPath}
                  onActivate={documents.setActiveKey}
                  onClose={documents.closeTab}
                  onAsk={askAboutSelection}
                  onReload={(path) => void documents.reloadFromDisk(path)}
                  onOverwrite={(path) => void save(path, { overwrite: true })}
                  onCompareDisk={(path) => void openDiff(path, { kind: "disk" })}
                />
                {ask && <AskPopover request={ask} onSubmit={(text) => void submitAsk(text)} onClose={() => setAsk(null)} />}
              </div>
              {previewUrl && <PreviewPane url={previewUrl} onClose={() => setPreviewUrl(null)} onScreenshot={attachScreenshot} onError={showError} />}
            </div>
            {terminalOpen && (
              <>
                <div role="separator" aria-orientation="horizontal" onPointerDown={drag("terminal")} className="h-1 shrink-0 cursor-row-resize bg-hairline/30 hover:bg-accent/50" />
                <div className="shrink-0 bg-card" style={{ height: layout.terminal }}>
                  <TerminalPanel key={id} ref={terminal} workspaceId={id} workspaceRoot={workspace.root} onSendToAster={sendTerminal} onOpenPreview={window.ogb?.ide?.previewOpen ? setPreviewUrl : undefined} onError={showError} />
                </div>
              </>
            )}
          </section>

          {fit.ai !== "closed" && (
            <>
              {fit.ai === "dock" && <div role="separator" aria-orientation="vertical" onPointerDown={drag("ai")} className="w-1 shrink-0 cursor-col-resize bg-hairline/30 hover:bg-accent/50" />}
              {/* Too narrow to dock beside the editor: it floats over it
                  instead (the assistant button in the title bar closes it). */}
              <aside
                aria-label="Assistant"
                className={cn("flex min-h-0 shrink-0 flex-col border-l border-hairline/40", fit.ai === "overlay" && "absolute bottom-0 right-0 top-0 z-30 bg-app shadow-2xl")}
                style={{ width: fit.aiWidth }}
              >
                <AssistantPane workspace={workspace} onBind={bind} onUnbind={unbind} />
              </aside>
            </>
          )}
        </div>

        <StatusBar
          workspace={workspace}
          git={git}
          cursor={active?.kind === "file" && active.status === "ready" ? cursor : null}
          language={active?.kind === "file" && language ? language : null}
          terminalOpen={terminalOpen}
          onToggleTerminal={() => setTerminalOpen((open) => !open)}
          onOpenScm={() => { setSideOpen(true); setPanel("scm"); }}
        />

        {quickOpen && (
          <QuickOpen
            files={files?.list ?? []}
            loading={files?.loading ?? true}
            onPick={(path) => { setQuickOpen(false); void openFile(path); }}
            onClose={() => setQuickOpen(false)}
          />
        )}
        {toast && (
          <div role="alert" className="absolute bottom-9 left-1/2 z-50 max-w-[520px] -translate-x-1/2 rounded-md border border-red-400/40 bg-card px-3 py-2 text-[12.5px] text-ink shadow-xl">
            {toast}
          </div>
        )}
      </main>
    </IdeComposerProvider>
  );
}
