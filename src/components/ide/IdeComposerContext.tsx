// How chat inside the ASTER IDE's assistant pane talks to the editor: the
// composer learns what it shows, and A2UI ide.open buttons open files in it.
// Kept free of Monaco and xterm so ChatView/GroupView can read
// it without pulling the IDE's lazy chunk into the main bundle.
import { createContext, useCallback, useContext, useRef } from "react";

import type { IdeOpenTarget } from "../../../shared/a2ui/ide-open";
import type { EditorContext } from "../../../shared/ide/editor-context";

export interface IdeComposerBridge {
  /** The editor's state right now: workspace, active file, selection… */
  capture(): EditorContext | undefined;
  /** The composer offers how files join its draft (the preview's
   * screenshot uses it); returns the withdrawal. */
  provideAttach?(attach: (files: File[]) => Promise<void>): () => void;
  /** Open a workspace file, at a line when given (A2UI ide.open). */
  openAt(target: IdeOpenTarget): void;
}

const IdeComposerContext = createContext<IdeComposerBridge | null>(null);

export const IdeComposerProvider = IdeComposerContext.Provider;

/** Null outside the IDE: ordinary chats send no editor context and cannot
 * open files. */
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
