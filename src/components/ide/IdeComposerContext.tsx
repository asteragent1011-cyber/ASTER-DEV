// How a chat composer inside the ASTER IDE's assistant pane learns what the
// editor shows. Kept free of Monaco and xterm so ChatView/GroupView can read
// it without pulling the IDE's lazy chunk into the main bundle.
import { createContext, useCallback, useContext, useRef } from "react";

import type { EditorContext } from "../../../shared/ide/editor-context";

export interface IdeComposerBridge {
  /** The editor's state right now: workspace, active file, selection… */
  capture(): EditorContext | undefined;
  /** The composer offers how files join its draft (the preview's
   * screenshot uses it); returns the withdrawal. */
  provideAttach?(attach: (files: File[]) => Promise<void>): () => void;
}

const IdeComposerContext = createContext<IdeComposerBridge | null>(null);

export const IdeComposerProvider = IdeComposerContext.Provider;

/** Null outside the IDE: ordinary chats send no editor context. */
export function useIdeComposer(): IdeComposerBridge | null {
  return useContext(IdeComposerContext);
}

/** The workbench's side of provideAttach: files handed over before a
 * composer is mounted wait for the first one that is. */
export function useComposerAttach(): {
  provideAttach: NonNullable<IdeComposerBridge["provideAttach"]>;
  attachFiles: (files: File[]) => void;
} {
  const attach = useRef<((files: File[]) => Promise<void>) | null>(null);
  const waiting = useRef<File[]>([]);
  const provideAttach = useCallback((next: (files: File[]) => Promise<void>) => {
    attach.current = next;
    const files = waiting.current.splice(0);
    if (files.length) void next(files);
    return () => { if (attach.current === next) attach.current = null; };
  }, []);
  const attachFiles = useCallback((files: File[]) => {
    if (attach.current) void attach.current(files);
    else waiting.current.push(...files);
  }, []);
  return { provideAttach, attachFiles };
}
