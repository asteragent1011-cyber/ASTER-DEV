// The workbench's open documents (files of the folder, or a bot's memory:
// src/lib/ide/documents.ts): one Monaco model per file, the tabs that
// show them, and what keeps each in step with the disk (saves with a version
// tag, reloads of clean files, a conflict notice for edited ones). Models
// live outside React state; tabs are what renders.
import { useCallback, useEffect, useRef, useState } from "react";
import type * as Monaco from "monaco-editor";

import { ApiError } from "@/state/store";
import { ideApi, isSaveConflict, type ChangeBatch } from "@/lib/ide/api";
import { isProjectPath, readDocument, writeDocument } from "@/lib/ide/documents";
import { baseName, languageForPath } from "@/lib/ide/workbench";
import type { RevealRequest, TabInfo } from "./EditorArea";

interface FileEntry {
  model: Monaco.editor.ITextModel;
  etag: string | null;
  savedVersion: number;
  listener: Monaco.IDisposable;
  /** what is on disk after a conflicting change, for Compare / Overwrite */
  disk?: { etag: string; content: string } | null;
}

/** What a diff tab shows on its left side. */
export type DiffBase = { kind: "head" } | { kind: "disk" } | { kind: "checkpoint"; hash: string; label: string };

type Loaded = { ok: true; model: Monaco.editor.ITextModel } | { ok: false; status: TabInfo["status"]; error?: string; image?: TabInfo["image"] };

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDirty(entry: FileEntry): boolean {
  return entry.model.getAlternativeVersionId() !== entry.savedVersion;
}

/** Replace the text as one undoable edit and call it saved. */
function adoptDiskText(entry: FileEntry, content: string, etag: string): void {
  entry.model.pushEditOperations([], [{ range: entry.model.getFullModelRange(), text: content }], () => null);
  entry.etag = etag;
  entry.savedVersion = entry.model.getAlternativeVersionId();
}

function diffKey(path: string, base: DiffBase): string {
  return base.kind === "checkpoint" ? `checkpoint:${base.hash}:${path}` : `${base.kind}:${path}`;
}

function diffLabels(base: DiffBase): NonNullable<TabInfo["diff"]> {
  switch (base.kind) {
    case "head": return { title: "HEAD ↔ working", left: "HEAD", right: "Now" };
    case "disk": return { title: "disk ↔ yours", left: "On disk", right: "Yours", editable: true };
    case "checkpoint": return { title: "checkpoint ↔ now", left: base.label, right: "Now" };
  }
}

export interface Documents {
  tabs: TabInfo[];
  activeKey: string | null;
  active: TabInfo | null;
  reveal: RevealRequest | null;
  setActiveKey: (key: string) => void;
  openFile: (path: string, at?: { line: number; column: number; length: number }) => Promise<void>;
  openDiff: (path: string, base: DiffBase) => Promise<void>;
  closeTab: (key: string) => void;
  save: (path: string, opts?: { overwrite?: boolean }) => Promise<boolean>;
  /** Save every edited file of the folder that does not conflict with the disk. */
  saveAllClean: () => Promise<void>;
  reloadFromDisk: (path: string) => Promise<void>;
  /** Bring open documents in step with a change on disk. */
  syncWithDisk: (batch: ChangeBatch) => Promise<void>;
  /** The same for open memory pages: no file watcher covers them. */
  syncMemory: () => Promise<void>;
}

export function useDocuments({ monaco, workspaceId, initialPaths, onError }: {
  monaco: typeof Monaco;
  workspaceId: string;
  initialPaths: readonly string[];
  onError: (text: string) => void;
}): Documents {
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [reveal, setReveal] = useState<RevealRequest | null>(null);

  const files = useRef(new Map<string, FileEntry>());
  const originals = useRef(new Map<string, Monaco.editor.ITextModel>());
  const tabsRef = useRef(tabs);
  useEffect(() => { tabsRef.current = tabs; }, [tabs]);

  const patchTab = useCallback((key: string, patch: Partial<TabInfo>) => {
    setTabs((current) => current.map((tab) => (tab.key === key ? { ...tab, ...patch } : tab)));
  }, []);

  const syncDirty = useCallback((path: string) => {
    const entry = files.current.get(path);
    if (!entry) return;
    const dirty = isDirty(entry);
    setTabs((current) => current.map((tab) => (tab.path === path && tab.dirty !== dirty ? { ...tab, dirty } : tab)));
  }, []);

  const createModel = useCallback((scheme: string, path: string, content: string, query?: string) => {
    const uri = monaco.Uri.from({ scheme, path: `/${workspaceId}/${path}`, query });
    monaco.editor.getModel(uri)?.dispose();
    return monaco.editor.createModel(content, languageForPath(path, monaco.languages.getLanguages()), uri);
  }, [monaco, workspaceId]);

  const createEntry = useCallback((path: string, content: string, etag: string | null) => {
    const model = createModel("aster-ide", path, content);
    files.current.set(path, { model, etag, savedVersion: model.getAlternativeVersionId(), listener: model.onDidChangeContent(() => syncDirty(path)) });
    return model;
  }, [createModel, syncDirty]);

  /** Load a file into a model once. "missing" files get an empty model
   * when allowed (a diff of a deleted file). */
  const ensureEntry = useCallback(async (path: string, opts: { allowMissing?: boolean } = {}): Promise<Loaded> => {
    const open = files.current.get(path);
    if (open) return { ok: true, model: open.model };
    try {
      const read = await readDocument(workspaceId, path);
      if (read.kind === "image") return { ok: false, status: "image", image: { src: ideApi.imageUrl(workspaceId, path, read.version), size: read.size } };
      if (read.kind !== "text") return { ok: false, status: read.kind };
      return { ok: true, model: files.current.get(path)?.model ?? createEntry(path, read.content, read.etag) };
    } catch (error) {
      if (opts.allowMissing && error instanceof ApiError && error.status === 404) {
        return { ok: true, model: files.current.get(path)?.model ?? createEntry(path, "", null) };
      }
      return { ok: false, status: "error", error: errorText(error) };
    }
  }, [workspaceId, createEntry]);

  const showTab = useCallback((tab: TabInfo) => {
    setTabs((current) => (current.some((existing) => existing.key === tab.key) ? current : [...current, tab]));
    setActiveKey(tab.key);
  }, []);

  const openFile = useCallback(async (path: string, at?: { line: number; column: number; length: number }) => {
    const known = files.current.get(path);
    showTab({ key: path, path, kind: "file", model: known?.model, status: known ? "ready" : "loading", dirty: known ? isDirty(known) : false });
    const result = await ensureEntry(path);
    patchTab(path, result.ok ? { status: "ready", model: result.model } : { status: result.status, error: result.error, image: result.image });
    if (at) setReveal({ path, ...at, nonce: Date.now() });
  }, [showTab, ensureEntry, patchTab]);

  const readOriginal = useCallback(async (path: string, base: DiffBase): Promise<string> => {
    if (base.kind === "head") return (await ideApi.gitHead(workspaceId, path)) ?? "";
    if (base.kind === "checkpoint") {
      const file = await ideApi.checkpointFile(workspaceId, base.hash, path);
      if (file.kind === "binary" || file.kind === "tooLarge") throw new Error("This file was binary or larger than 5 MB at that checkpoint.");
      return file.kind === "text" ? file.content : "";
    }
    return files.current.get(path)?.disk?.content ?? "";
  }, [workspaceId]);

  const openDiff = useCallback(async (path: string, base: DiffBase) => {
    const key = diffKey(path, base);
    const known = files.current.get(path);
    showTab({ key, path, kind: "diff", diff: diffLabels(base), status: "loading", dirty: known ? isDirty(known) : false });
    const result = await ensureEntry(path, { allowMissing: true });
    if (!result.ok) {
      patchTab(key, { status: result.status, error: result.error, image: result.image });
      return;
    }
    try {
      const text = await readOriginal(path, base);
      const shown = originals.current.get(key);
      const original = shown ?? createModel("aster-ide-original", path, text, key);
      if (shown && shown.getValue() !== text) shown.setValue(text);
      originals.current.set(key, original);
      patchTab(key, { status: "ready", model: result.model, original });
    } catch (error) {
      patchTab(key, { status: "error", error: errorText(error) });
    }
  }, [showTab, ensureEntry, patchTab, readOriginal, createModel]);

  /** Drop models no tab shows any more. */
  const collect = useCallback((remaining: readonly TabInfo[]) => {
    const used = new Set(remaining.map((tab) => tab.path));
    for (const [path, entry] of files.current) {
      if (used.has(path)) continue;
      entry.listener.dispose();
      entry.model.dispose();
      files.current.delete(path);
    }
    const keys = new Set(remaining.map((tab) => tab.key));
    for (const [key, model] of originals.current) {
      if (keys.has(key)) continue;
      model.dispose();
      originals.current.delete(key);
    }
  }, []);

  const closeTab = useCallback((key: string) => {
    const index = tabsRef.current.findIndex((candidate) => candidate.key === key);
    const tab = tabsRef.current[index];
    if (!tab) return;
    const remaining = tabsRef.current.filter((candidate) => candidate.key !== key);
    // the edits live as long as any tab shows the file
    const last = !remaining.some((other) => other.path === tab.path);
    if (last && tab.dirty && !window.confirm(`${baseName(tab.path)} has unsaved changes. Close it anyway?`)) return;
    setTabs(remaining);
    collect(remaining);
    setActiveKey((current) => (current === key ? (remaining[Math.min(index, remaining.length - 1)]?.key ?? null) : current));
  }, [collect]);

  useEffect(() => {
    const openFiles = files.current;
    const openOriginals = originals.current;
    return () => {
      for (const entry of openFiles.values()) { entry.listener.dispose(); entry.model.dispose(); }
      openFiles.clear();
      for (const model of openOriginals.values()) model.dispose();
      openOriginals.clear();
    };
  }, []);

  // reopen last session's tabs, remember the current ones
  useEffect(() => {
    for (const path of initialPaths) void openFile(path);
    // once per workspace mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const paths = tabs.filter((tab) => tab.kind === "file" && isProjectPath(tab.path)).map((tab) => tab.path);
    const timer = window.setTimeout(() => { void ideApi.saveTabs(workspaceId, paths).catch(() => {}); }, 800);
    return () => window.clearTimeout(timer);
  }, [tabs, workspaceId]);

  /** Record what is on disk instead of what the edits started from. An open
   * merge shows that version, never an older one: saving the merge replaces
   * exactly what its left side shows. */
  const setDisk = useCallback((path: string, entry: FileEntry, disk: FileEntry["disk"]) => {
    entry.disk = disk;
    const merging = originals.current.get(diffKey(path, { kind: "disk" }));
    const shown = disk === undefined ? entry.model.getValue() : disk?.content ?? "";
    if (merging && merging.getValue() !== shown) merging.setValue(shown);
    const notice = disk === undefined ? undefined : disk ? "changed" : "deleted";
    setTabs((current) => current.map((tab) => (tab.path === path && tab.disk !== notice ? { ...tab, disk: notice } : tab)));
  }, []);

  const save = useCallback(async (path: string, opts: { overwrite?: boolean } = {}) => {
    const entry = files.current.get(path);
    if (!entry) return false;
    const content = entry.model.getValue();
    const version = entry.model.getAlternativeVersionId();
    const etag = opts.overwrite && entry.disk !== undefined ? (entry.disk?.etag ?? null) : entry.etag;
    try {
      const saved = await writeDocument(workspaceId, path, content, etag);
      entry.etag = saved.etag;
      entry.savedVersion = version;
      if (saved.content !== content && entry.model.getAlternativeVersionId() === version) adoptDiskText(entry, saved.content, saved.etag);
      setDisk(path, entry, undefined);
      syncDirty(path);
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && isSaveConflict(error.body)) {
        setDisk(path, entry, error.body.current);
        // the bot wrote to its memory meanwhile: merge, rather than choose
        if (!isProjectPath(path)) void openDiff(path, { kind: "disk" });
      } else {
        onError(errorText(error));
      }
      return false;
    }
  }, [workspaceId, setDisk, syncDirty, openDiff, onError]);

  const saveAllClean = useCallback(async () => {
    const dirty = new Set(tabsRef.current.filter((tab) => tab.dirty && !tab.disk && isProjectPath(tab.path)).map((tab) => tab.path));
    await Promise.all([...dirty].map((path) => save(path)));
  }, [save]);

  const reloadFromDisk = useCallback(async (path: string) => {
    const entry = files.current.get(path);
    if (!entry) return;
    try {
      const read = await readDocument(workspaceId, path);
      if (read.kind !== "text") return;
      adoptDiskText(entry, read.content, read.etag);
      setDisk(path, entry, undefined);
      syncDirty(path);
    } catch (error) {
      onError(errorText(error));
    }
  }, [workspaceId, setDisk, syncDirty, onError]);

  const syncEntry = useCallback(async (path: string, entry: FileEntry) => {
    try {
      const read = await readDocument(workspaceId, path);
      if (read.kind !== "text" || read.etag === entry.etag) return;
      const dirty = isDirty(entry);
      if (entry.model.getValue() === read.content) {
        entry.etag = read.etag;
        if (!dirty) entry.savedVersion = entry.model.getAlternativeVersionId();
      } else if (dirty) {
        setDisk(path, entry, { etag: read.etag, content: read.content });
      } else {
        adoptDiskText(entry, read.content, read.etag);
        setDisk(path, entry, undefined);
        syncDirty(path);
      }
    } catch (error) {
      // a diff of a deleted file starts out missing: that is no news
      if (error instanceof ApiError && error.status === 404 && entry.etag !== null) {
        setDisk(path, entry, null);
      }
    }
  }, [workspaceId, setDisk, syncDirty]);

  const syncWithDisk = useCallback(async (batch: ChangeBatch) => {
    // pictures have no model: look again so the preview follows the file
    const pictures = tabsRef.current.filter((tab) => tab.image && (batch.all || batch.paths?.includes(tab.path)));
    for (const tab of pictures) {
      const result = await ensureEntry(tab.path);
      // a file being rewritten can be missing for a moment: keep its image
      // info so the next change brings the preview back
      patchTab(tab.key, result.ok ? { status: "ready", model: result.model, image: undefined } : { status: result.status, error: result.error, image: result.image ?? tab.image });
    }
    for (const path of batch.all ? [...files.current.keys()] : batch.paths ?? []) {
      const entry = files.current.get(path);
      if (entry) await syncEntry(path, entry);
    }
  }, [ensureEntry, patchTab, syncEntry]);

  const syncMemory = useCallback(
    () => syncWithDisk({ paths: [...files.current.keys()].filter((path) => !isProjectPath(path)) }),
    [syncWithDisk],
  );

  return {
    tabs,
    activeKey,
    active: tabs.find((tab) => tab.key === activeKey) ?? null,
    reveal,
    setActiveKey,
    openFile,
    openDiff,
    closeTab,
    save,
    saveAllClean,
    reloadFromDisk,
    syncWithDisk,
    syncMemory,
  };
}
