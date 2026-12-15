import { createContext, useContext } from "react";

/** A conversation shown as a side pane (the IDE's assistant): one slim
 * header row, no companion stage above the transcript. The pane around it
 * already names the bot or room. */
export const CompactChatContext = createContext(false);

export function useCompactChat(): boolean {
  return useContext(CompactChatContext);
}
