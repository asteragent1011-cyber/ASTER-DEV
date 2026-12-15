// Which folder the IDE has open, and "show this checkpoint there", shared by
// every window of the app. The IDE is usually a window of its own, so both
// go through localStorage: its storage event reaches the other windows, and
// a window that is still opening finds the request waiting.
import { useEffect, useRef, useSyncExternalStore } from "react";

const OPEN_ROOT = "aster.ide.openRoot";
const SHOW_CHECKPOINT = "aster.ide.showCheckpoint";
/** The storage event skips the window that wrote; this one does not. */
const CHANGED = "aster-ide-workspace";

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

export function announceOpenRoot(root: string | null): void {
  write(OPEN_ROOT, root);
}

/** The folder open in the IDE, or null: none, or this window cannot show
 * the IDE (a browser, a phone, another computer's workspace). */
export function useOpenRoot(): string | null {
  const root = useSyncExternalStore(subscribe, () => localStorage.getItem(OPEN_ROOT), () => null);
  return root !== null && window.ogb?.ide && window.ogb.remoteClient?.active !== true ? root : null;
}

export function parseCheckpointRequest(raw: string | null): CheckpointRequest | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<CheckpointRequest> | null;
    return typeof value?.root === "string" && typeof value.hash === "string" && typeof value.nonce === "number"
      ? { root: value.root, hash: value.hash, nonce: value.nonce }
      : null;
  } catch {
    return null;
  }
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
