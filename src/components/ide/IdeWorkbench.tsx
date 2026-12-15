// ASTER IDE: a VS Code–style workbench whose assistant is a real ASTER bot
// task or room working in the open folder. Loaded lazily (App.tsx) so
// Monaco and xterm never weigh on the chat. Files, search and git go
// through /api/ide (desktop-owner only); turns go through the ordinary send
// routes with the editor's context attached; terminals live in Electron's
// main process.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import type * as Monaco from "monaco-editor";
import { Bot as BotIcon, Brain, Files, FolderOpen, GitBranch, Loader2, PanelBottom, PanelRight, Search, Trash2, X } from "lucide-react";

import { ApiError, useStore } from "@/state/store";
import { cn } from "@/lib/cn";
import { ideApi, isSaveConflict, type ChangeBatch, type GitStatus, type IdeWorkspace } from "@/lib/ide/api";
import { PROJECT_MEMORY_FILES, captureEditorContext, fitPanes, gitDecorations, isIdeWindow, languageForPath, parentOf, shortcutLabel } from "@/lib/ide/workbench";
import { useDesktopCapabilities } from "@/components/DesktopCapabilities";
import { applySkinTheme, setupMonaco } from "./monaco-setup";
import { EditorArea, type EditorCallbacks, type RevealRequest, type TabInfo } from "./EditorArea";
import { ExplorerPanel, type ExplorerHandle } from "./ExplorerPanel";
import { SearchPanel } from "./SearchPanel";
import { ScmPanel } from "./ScmPanel";
import { MemoryPanel } from "./MemoryPanel";
import { QuickOpen } from "./QuickOpen";
import { TerminalPanel, type TerminalHandle } from "./TerminalPanel";
import { AssistantPane } from "./AssistantPane";
import { StatusBar } from "./StatusBar";
import { AskPopover, type AskRequest } from "./AskPopover";
import { IdeComposerProvider, type IdeComposerBridge } from "./IdeComposerContext";

const LAST_WORKSPACE = "aster.ide.workspace";
const LAYOUT = "aster.ide.layout";

type Panel = "explorer" | "search" | "scm" | "memory";

interface FileEntry {
  model: Monaco.editor.ITextModel;
  etag: string | null;
  savedVersion: number;
  listener: Monaco.IDisposable;
  /** what is on disk after a conflicting change, for Compare / Overwrite */
  disk?: { etag: string; content: string } | null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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

  const refresh = useCallback(() => ideApi.list().then(setWorkspaces).catch((e) => setError(message(e))), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const workspace = workspaces?.find((candidate) => candidate.id === workspaceId) ?? null;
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
      setError(message(e));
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
  // A folded side panel opens over the editor from its activity icon, and
  // folds again once a file opens or the editor is clicked.
  const [peek, setPeek] = useState(false);
  const sideShown = fit.side === "dock" || (fit.side === "folded" && peek);
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ line: number; column: number } | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [reveal, setReveal] = useState<RevealRequest | null>(null);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [files, setFiles] = useState<{ list: string[]; loading: boolean } | null>(null);
  const [memoryFiles, setMemoryFiles] = useState<string[]>([]);
  const [ask, setAsk] = useState<(AskRequest & { terminal?: string; selection?: { path: string; startLine: number; endLine: number; text: string } }) | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [searchFocus, setSearchFocus] = useState(0);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const filesRef = useRef(new Map<string, FileEntry>());
  const diffOriginals = useRef(new Map<string, Monaco.editor.ITextModel>());
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const selectionRef = useRef<{ startLine: number; endLine: number; text: string } | null>(null);
  const explorer = useRef<ExplorerHandle>(null);
  const terminal = useRef<TerminalHandle>(null);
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

  // ── models ─────────────────────────────────────────────────────────
  const uriFor = useCallback((scheme: string, path: string) => monaco.Uri.from({ scheme, path: `/${id}/${path}` }), [monaco, id]);

  const syncDirty = useCallback((path: string) => {
    const entry = filesRef.current.get(path);
    if (!entry) return;
    const dirty = entry.model.getAlternativeVersionId() !== entry.savedVersion;
    setTabs((current) => current.map((tab) => (tab.path === path && tab.kind === "file" && tab.dirty !== dirty ? { ...tab, dirty } : tab)));
  }, []);

  const createEntry = useCallback((path: string, content: string, etag: string | null) => {
    const uri = uriFor("aster-ide", path);
    monaco.editor.getModel(uri)?.dispose();
    const model = monaco.editor.createModel(content, languageForPath(path, monaco.languages.getLanguages()), uri);
    const entry: FileEntry = { model, etag, savedVersion: model.getAlternativeVersionId(), listener: model.onDidChangeContent(() => syncDirty(path)) };
    filesRef.current.set(path, entry);
    return entry;
  }, [monaco, uriFor, syncDirty]);

  /** Load a file into a model once. "missing" files get an empty model
   * when allowed (a diff of a deleted file). */
  const ensureEntry = useCallback(async (path: string, opts: { allowMissing?: boolean } = {}): Promise<{ ok: true } | { ok: false; status: TabInfo["status"]; error?: string; image?: TabInfo["image"] }> => {
    if (filesRef.current.has(path)) return { ok: true };
    try {
      const read = await ideApi.read(id, path);
      if (read.kind === "image") return { ok: false, status: "image", image: { src: ideApi.imageUrl(id, path, read.version), size: read.size } };
      if (read.kind !== "text") return { ok: false, status: read.kind };
      if (!filesRef.current.has(path)) createEntry(path, read.content, read.etag);
      return { ok: true };
    } catch (error) {
      if (opts.allowMissing && error instanceof ApiError && error.status === 404) {
        if (!filesRef.current.has(path)) createEntry(path, "", null);
        return { ok: true };
      }
      return { ok: false, status: "error", error: message(error) };
    }
  }, [id, createEntry]);

  const upsertTab = useCallback((tab: TabInfo) => {
    setTabs((current) => (current.some((existing) => existing.key === tab.key) ? current : [...current, tab]));
    setActiveKey(tab.key);
  }, []);

  const patchTab = useCallback((key: string, patch: Partial<TabInfo>) => {
    setTabs((current) => current.map((tab) => (tab.key === key ? { ...tab, ...patch } : tab)));
  }, []);

  const openFile = useCallback(async (path: string, at?: { line: number; column: number; length: number }) => {
    upsertTab({ key: path, path, kind: "file", status: filesRef.current.has(path) ? "ready" : "loading", dirty: false });
    const result = await ensureEntry(path);
    patchTab(path, result.ok ? { status: "ready" } : { status: result.status, error: result.error, image: result.image });
    if (at) setReveal({ path, ...at, nonce: Date.now() });
    rerender();
  }, [upsertTab, ensureEntry, patchTab]);

  const openDiff = useCallback(async (path: string, against: "head" | "disk") => {
    const key = `${against}:${path}`;
    upsertTab({ key, path, kind: "diff", label: against === "head" ? "HEAD ↔ working" : "disk ↔ yours", status: "loading", dirty: false });
    const result = await ensureEntry(path, { allowMissing: true });
    if (!result.ok) {
      patchTab(key, { status: result.status, error: result.error, image: result.image });
      return;
    }
    let original: string;
    try {
      original = against === "head"
        ? (await ideApi.gitHead(id, path)) ?? ""
        : filesRef.current.get(path)?.disk?.content ?? "";
    } catch (error) {
      patchTab(key, { status: "error", error: message(error) });
      return;
    }
    diffOriginals.current.get(key)?.dispose();
    const uri = uriFor(`aster-ide-${against}`, path);
    monaco.editor.getModel(uri)?.dispose();
    diffOriginals.current.set(key, monaco.editor.createModel(original, languageForPath(path, monaco.languages.getLanguages()), uri));
    patchTab(key, { status: "ready" });
    rerender();
  }, [upsertTab, ensureEntry, patchTab, id, uriFor, monaco]);

  /** Drop models no tab shows any more. */
  const collect = useCallback((remaining: readonly TabInfo[]) => {
    const used = new Set(remaining.map((tab) => tab.path));
    for (const [path, entry] of filesRef.current) {
      if (used.has(path)) continue;
      entry.listener.dispose();
      entry.model.dispose();
      filesRef.current.delete(path);
    }
    const keys = new Set(remaining.map((tab) => tab.key));
    for (const [key, model] of diffOriginals.current) {
      if (keys.has(key)) continue;
      model.dispose();
      diffOriginals.current.delete(key);
    }
  }, []);

  const closeTab = useCallback((key: string) => {
    const tab = tabsRef.current.find((candidate) => candidate.key === key);
    if (!tab) return;
    if (tab.kind === "file" && tab.dirty && !window.confirm(`${tab.path} has unsaved changes. Close it anyway?`)) return;
    const index = tabsRef.current.indexOf(tab);
    const remaining = tabsRef.current.filter((candidate) => candidate.key !== key);
    // a diff of an unsaved file must not drop the edits with it
    const keep = tab.kind === "diff" && filesRef.current.get(tab.path) && tabsRef.current.some((other) => other.kind === "file" && other.path === tab.path);
    setTabs(remaining);
    if (!keep) collect(remaining);
    setActiveKey((current) => (current === key ? (remaining[Math.min(index, remaining.length - 1)]?.key ?? null) : current));
  }, [collect]);

  useEffect(() => () => {
    for (const entry of filesRef.current.values()) { entry.listener.dispose(); entry.model.dispose(); }
    filesRef.current.clear();
    for (const model of diffOriginals.current.values()) model.dispose();
    diffOriginals.current.clear();
  }, []);

  // reopen last session's tabs, remember the current ones
  useEffect(() => {
    for (const path of workspace.openTabs ?? []) void openFile(path);
    // once per workspace mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const paths = tabs.filter((tab) => tab.kind === "file").map((tab) => tab.path);
    const timer = window.setTimeout(() => { void ideApi.saveTabs(id, paths).catch(() => {}); }, 800);
    return () => window.clearTimeout(timer);
  }, [tabs, id]);

  // ── save, reload, overwrite ────────────────────────────────────────
  const save = useCallback(async (path: string, opts: { overwrite?: boolean } = {}) => {
    const entry = filesRef.current.get(path);
    if (!entry) return false;
    const content = entry.model.getValue();
    const version = entry.model.getAlternativeVersionId();
    const etag = opts.overwrite ? (entry.disk ? entry.disk.etag : null) : entry.etag;
    try {
      const saved = await ideApi.write(id, path, content, etag);
      entry.etag = saved.etag;
      entry.savedVersion = version;
      entry.disk = undefined;
      patchTab(path, { disk: undefined });
      syncDirty(path);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && isSaveConflict(error.body)) {
        entry.disk = error.body.current;
        patchTab(path, { disk: error.body.current ? "changed" : "deleted" });
        return false;
      }
      showError(message(error));
      return false;
    }
  }, [id, patchTab, syncDirty, showError]);

  const reloadFromDisk = useCallback(async (path: string) => {
    const entry = filesRef.current.get(path);
    if (!entry) return;
    try {
      const read = await ideApi.read(id, path);
      if (read.kind !== "text") return;
      entry.model.pushEditOperations([], [{ range: entry.model.getFullModelRange(), text: read.content }], () => null);
      entry.etag = read.etag;
      entry.savedVersion = entry.model.getAlternativeVersionId();
      entry.disk = undefined;
      patchTab(path, { disk: undefined });
      syncDirty(path);
    } catch (error) {
      showError(message(error));
    }
  }, [id, patchTab, syncDirty, showError]);

  const saveAllClean = useCallback(async () => {
    const dirty = tabsRef.current.filter((tab) => tab.kind === "file" && tab.dirty && !tab.disk).map((tab) => tab.path);
    await Promise.all(dirty.map((path) => save(path)));
  }, [save]);

  // ── what changed on disk (bots, terminals, other editors) ──────────
  const gitTimer = useRef<number | undefined>(undefined);
  const refreshGit = useCallback(() => {
    window.clearTimeout(gitTimer.current);
    gitTimer.current = window.setTimeout(() => { void ideApi.gitStatus(id).then(setGit).catch(() => {}); }, 300);
  }, [id]);

  const checkMemoryFiles = useCallback(async () => {
    const present = await Promise.all(PROJECT_MEMORY_FILES.map((path) => ideApi.read(id, path).then(() => path, () => null)));
    setMemoryFiles(present.filter((path): path is (typeof PROJECT_MEMORY_FILES)[number] => path !== null));
  }, [id]);

  useEffect(() => {
    refreshGit();
    void checkMemoryFiles();
    return () => window.clearTimeout(gitTimer.current);
  }, [refreshGit, checkMemoryFiles]);

  const onDiskChange = useCallback(async (batch: ChangeBatch) => {
    explorer.current?.refresh(batch.all ? "all" : batch.paths ?? []);
    refreshGit();
    setFiles(null);
    const changed = batch.all ? [...filesRef.current.keys()] : (batch.paths ?? []).filter((path) => filesRef.current.has(path));
    if (batch.all || (batch.paths ?? []).some((path) => (PROJECT_MEMORY_FILES as readonly string[]).includes(path) || path === ".aster")) void checkMemoryFiles();
    // pictures have no model: look again so the preview follows the file
    const pictures = tabsRef.current.filter((tab) => tab.image && (batch.all || batch.paths?.includes(tab.path)));
    for (const tab of pictures) {
      const result = await ensureEntry(tab.path);
      // a file being rewritten can be missing for a moment: keep its image
      // info so the next change brings the preview back
      patchTab(tab.key, result.ok ? { status: "ready", image: undefined } : { status: result.status, error: result.error, image: result.image ?? tab.image });
    }
    for (const path of changed) {
      const entry = filesRef.current.get(path);
      if (!entry) continue;
      try {
        const read = await ideApi.read(id, path);
        if (read.kind !== "text" || read.etag === entry.etag) continue;
        const dirty = entry.model.getAlternativeVersionId() !== entry.savedVersion;
        if (entry.model.getValue() === read.content) {
          entry.etag = read.etag;
          if (!dirty) entry.savedVersion = entry.model.getAlternativeVersionId();
          continue;
        }
        if (!dirty) {
          entry.model.pushEditOperations([], [{ range: entry.model.getFullModelRange(), text: read.content }], () => null);
          entry.etag = read.etag;
          entry.savedVersion = entry.model.getAlternativeVersionId();
          syncDirty(path);
        } else {
          entry.disk = { etag: read.etag, content: read.content };
          patchTab(path, { disk: "changed" });
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          entry.disk = null;
          patchTab(path, { disk: "deleted" });
        }
      }
    }
  }, [id, refreshGit, checkMemoryFiles, syncDirty, patchTab, ensureEntry]);

  const onDiskChangeRef = useRef(onDiskChange);
  onDiskChangeRef.current = onDiskChange;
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
      ideApi.files(id).then((result) => setFiles({ list: result.files, loading: false })).catch((error) => { setFiles({ list: [], loading: false }); showError(message(error)); });
      return { list: [], loading: true };
    });
  }, [id, showError]);

  // ── assistant ──────────────────────────────────────────────────────
  const assistant = workspace.assistant;
  const bot = assistant?.kind === "bot" ? state.bots.find((candidate) => candidate.id === assistant.id) : undefined;
  const group = assistant?.kind === "room" ? state.groups.find((candidate) => candidate.id === assistant.id) : undefined;
  const targetName = bot?.name ?? group?.name ?? null;
  const askLabel = bot ? `Ask ${bot.name}` : group ? `Send to ${group.name}` : "Ask ASTER";
  const active = tabs.find((tab) => tab.key === activeKey) ?? null;
  const activePath = active?.path;

  const snapshot = useCallback((extra: { selection?: { path: string; startLine: number; endLine: number; text: string }; terminal?: string } = {}) => {
    const entry = activePath ? filesRef.current.get(activePath) : undefined;
    return captureEditorContext({
      root,
      name: workspace.name,
      ...(activePath ? { activeFile: activePath } : {}),
      ...(cursor && activePath ? { cursor } : {}),
      openTabs: tabsRef.current.filter((tab) => tab.kind === "file").map((tab) => tab.path),
      memoryFiles,
      ...(extra.selection ? { selection: { ...extra.selection, ...(entry ? { language: entry.model.getLanguageId() } : {}) } } : {}),
      ...(extra.terminal ? { terminal: extra.terminal } : {}),
    });
  }, [root, workspace.name, activePath, cursor, memoryFiles]);

  // The assistant pane's own composer: every send carries the editor's
  // state (and saves clean edits first, so the turn's checkpoint and the
  // bot both see what is on screen).
  const composerBridge = useMemo<IdeComposerBridge>(() => ({
    capture() {
      void saveAllClean();
      const selection = selectionRef.current && activePath ? { path: activePath, ...selectionRef.current } : undefined;
      return snapshot(selection ? { selection } : {});
    },
  }), [saveAllClean, snapshot, activePath]);

  const bind = useCallback(async (kind: "bot" | "room", targetId: string) => {
    try {
      onWorkspace(await ideApi.bind(id, kind, targetId));
    } catch (error) {
      showError(message(error));
    }
  }, [id, onWorkspace, showError]);

  const unbind = useCallback(() => {
    void ideApi.unbind(id).then(onWorkspace).catch((error) => showError(message(error)));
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
    if (!selection || !activePath) return;
    if (!targetName) return needAssistant();
    setAsk({ kind: "selection", label: `${activePath}:${selection.startLine}-${selection.endLine}`, defaultText: "", targetName, selection: { path: activePath, ...selection } });
  };

  const sendTerminal = (text: string) => {
    if (!targetName) return needAssistant();
    if (!text.trim()) return showError("The terminal has no output to send yet.");
    const first = text.trim().split("\n").find((line) => line.trim()) ?? "terminal output";
    setAsk({ kind: "terminal", label: first.slice(0, 120), defaultText: "This failed in the terminal. Find the cause and fix it.", targetName, terminal: text });
  };

  const openBotMemory = bot ? () => dispatch({ type: "toggleSettings", open: true, section: "memory", botId: bot.id }) : undefined;

  // ── keyboard ───────────────────────────────────────────────────────
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandler.current = (event) => {
    const mod = event.metaKey || event.ctrlKey;
    if (event.ctrlKey && event.key === "`") { event.preventDefault(); setTerminalOpen((open) => !open); return; }
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "p" && !event.shiftKey) { event.preventDefault(); openQuick(); }
    else if (key === "f" && event.shiftKey) { event.preventDefault(); setSideOpen(true); setPanel("search"); setSearchFocus((n) => n + 1); }
    else if (key === "b" && !event.shiftKey) { event.preventDefault(); setSideOpen((open) => !open); }
    else if (key === "s" && activePath && active?.kind === "file") { event.preventDefault(); void save(activePath); }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const callbacks = useMemo<EditorCallbacks>(() => ({
    onSave: () => { if (activePath) void save(activePath); },
    onQuickOpen: openQuick,
    onCursor: setCursor,
    onSelection: (selection) => {
      selectionRef.current = selection;
      setHasSelection(Boolean(selection?.text.trim()));
    },
  }), [activePath, save, openQuick]);

  const entry = activePath ? filesRef.current.get(activePath) : undefined;
  const diffOriginal = active?.kind === "diff" ? diffOriginals.current.get(active.key) : undefined;
  const decorations = useMemo(() => gitDecorations(git?.files ?? []), [git]);
  useEffect(() => { setPeek(false); }, [activeKey]);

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
    { id: "memory", label: "Project memory", icon: <Brain size={20} /> },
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
                {panel === "scm" && <ScmPanel status={git} onOpenDiff={(path) => void openDiff(path, "head")} onRefresh={refreshGit} />}
                {panel === "memory" && (
                  <MemoryPanel workspaceId={id} present={memoryFiles} botName={bot?.name} onOpen={(path) => void openFile(path)} onOpenBotMemory={openBotMemory} onCreated={() => void checkMemoryFiles()} onError={showError} />
                )}
              </aside>
              {fit.side === "dock" && <div role="separator" aria-orientation="vertical" onPointerDown={drag("side")} className="w-1 shrink-0 cursor-col-resize bg-hairline/30 hover:bg-accent/50" />}
            </>
          )}

          <section className="flex min-h-0 min-w-0 flex-1 flex-col" onPointerDown={() => { if (peek) setPeek(false); }}>
            <div className="relative min-h-0 flex-1">
              <EditorArea
                monaco={monaco}
                theme={theme}
                tabs={tabs}
                activeKey={activeKey}
                model={active?.kind === "file" ? entry?.model ?? null : null}
                diff={active?.kind === "diff" && entry && diffOriginal ? { original: diffOriginal, modified: entry.model } : null}
                callbacks={callbacks}
                reveal={reveal}
                askLabel={askLabel}
                hasSelection={hasSelection}
                onActivate={setActiveKey}
                onClose={closeTab}
                onAsk={askAboutSelection}
                onReload={(path) => void reloadFromDisk(path)}
                onOverwrite={(path) => void save(path, { overwrite: true })}
                onCompareDisk={(path) => void openDiff(path, "disk")}
              />
              {ask && <AskPopover request={ask} onSubmit={(text) => void submitAsk(text)} onClose={() => setAsk(null)} />}
            </div>
            {terminalOpen && (
              <>
                <div role="separator" aria-orientation="horizontal" onPointerDown={drag("terminal")} className="h-1 shrink-0 cursor-row-resize bg-hairline/30 hover:bg-accent/50" />
                <div className="shrink-0 bg-card" style={{ height: layout.terminal }}>
                  <TerminalPanel key={id} ref={terminal} workspaceId={id} onSendToAster={sendTerminal} onError={showError} />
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
          language={entry && active?.kind === "file" ? entry.model.getLanguageId() : null}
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
