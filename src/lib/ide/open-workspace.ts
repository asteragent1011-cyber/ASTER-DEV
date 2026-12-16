// Which folder the IDE has open, and "show this checkpoint there", shared by
// every window of the app. The IDE is usually a window of its own, so both
// go through localStorage: its storage event reaches the other windows, and
// a window that is still opening finds the request waiting.
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

const OPEN_WORKSPACE = "aster.ide.open";
const SHOW_CHECKPOINT = "aster.ide.showCheckpoint";
/** The storage event skips the window that wrote; this one does not. */
const CHANGED = "aster-ide-workspace";

export interface OpenWorkspace {
  id: string;
  root: string;
}

export interface CheckpointRequest {
  root: string;
  hash: string;
  nonce: number;
}

function write(key: string, value: string | null): void {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(listener: () => void): () => void {
  window.addEventListener("storage", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(CHANGED, listener);
  };
}

function parseRecord(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" ? value as Record<string, unknown> | null : null;
  } catch {
    return null;
  }
}

export function parseOpenWorkspace(raw: string | null): OpenWorkspace | null {
  const value = parseRecord(raw);
  return typeof value?.id === "string" && typeof value.root === "string" ? { id: value.id, root: value.root } : null;
}

export function parseCheckpointRequest(raw: string | null): CheckpointRequest | null {
  const value = parseRecord(raw);
  return typeof value?.root === "string" && typeof value.hash === "string" && typeof value.nonce === "number"
    ? { root: value.root, hash: value.hash, nonce: value.nonce }
    : null;
}

export function announceOpenWorkspace(open: OpenWorkspace | null): void {
  write(OPEN_WORKSPACE, open && JSON.stringify(open));
}

/** The workspace open in the IDE, or null: none, or this window cannot show
 * the IDE (a browser, a phone, another computer's workspace). */
export function useOpenWorkspace(): OpenWorkspace | null {
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(OPEN_WORKSPACE), () => null);
  const open = useMemo(() => parseOpenWorkspace(raw), [raw]);
  return open && window.ogb?.ide && window.ogb.remoteClient?.active !== true ? open : null;
}

/** Show a checkpoint in the IDE, bringing its window forward. */
export function showCheckpointInIde(root: string, hash: string): void {
  write(SHOW_CHECKPOINT, JSON.stringify({ root, hash, nonce: Date.now() } satisfies CheckpointRequest));
  void window.ogb?.ide?.openWindow?.();
}

/** For the workbench: take requests for its folder, each one once. */
export function useCheckpointRequests(root: string, onRequest: (request: CheckpointRequest) => void): void {
  const handle = useRef(onRequest);
  useEffect(() => { handle.current = onRequest; }, [onRequest]);
  useEffect(() => {
    const take = () => {
      const request = parseCheckpointRequest(localStorage.getItem(SHOW_CHECKPOINT));
      if (request?.root !== root) return;
      localStorage.removeItem(SHOW_CHECKPOINT);
      handle.current(request);
    };
    take();
    return subscribe(take);
  }, [root]);
}
