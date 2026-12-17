import type { AppState } from "@/state/store";

export type RailDestination = "home" | "chat" | "projects" | "code" | "knowledge" | "settings";

/** The one rail item that says where the person is. The chat list can stay
 * open beside another view; only in the chat view does it make that view Chat
 * rather than Home. Routines has its own button, so it is none of these. */
export function railDestination(
  state: Pick<AppState, "activeView" | "pluginsOpen" | "appSettingsOpen">,
  chatListOpen: boolean,
): RailDestination | null {
  if (state.appSettingsOpen) return "settings";
  if (state.pluginsOpen) return "knowledge";
  switch (state.activeView) {
    case "team-map": return "projects";
    case "ide": return "code";
    case "routines": return null;
    default: return chatListOpen ? "chat" : "home";
  }
}
