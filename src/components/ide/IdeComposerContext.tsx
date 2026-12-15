// How a chat composer inside the ASTER IDE's assistant pane learns what the
// editor shows. Kept free of Monaco and xterm so ChatView/GroupView can read
// it without pulling the IDE's lazy chunk into the main bundle.
import { createContext, useContext } from "react";

import type { EditorContext } from "../../../shared/ide/editor-context";

export interface IdeComposerBridge {
  /** The editor's state right now: workspace, active file, selection… */
  capture(): EditorContext | undefined;
}

const IdeComposerContext = createContext<IdeComposerBridge | null>(null);

export const IdeComposerProvider = IdeComposerContext.Provider;

/** Null outside the IDE: ordinary chats send no editor context. */
export function useIdeComposer(): IdeComposerBridge | null {
  return useContext(IdeComposerContext);
}
