import { describe, expect, it } from "vitest";
import { railDestination } from "./rail-destination";

const chat = { activeView: "chat", pluginsOpen: false, appSettingsOpen: false } as const;

describe("railDestination", () => {
  it("is Home or Chat in the chat view, by whether the chat list is open", () => {
    expect(railDestination(chat, false)).toBe("home");
    expect(railDestination(chat, true)).toBe("chat");
  });

  it("names the open view even while the chat list stays open beside it", () => {
    expect(railDestination({ ...chat, activeView: "team-map" }, true)).toBe("projects");
    expect(railDestination({ ...chat, activeView: "ide" }, true)).toBe("code");
  });

  it("names the page opened on top of the view", () => {
    expect(railDestination({ ...chat, activeView: "team-map", pluginsOpen: true }, true)).toBe("knowledge");
    expect(railDestination({ ...chat, appSettingsOpen: true }, true)).toBe("settings");
  });
});
