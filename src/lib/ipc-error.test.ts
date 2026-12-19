import { describe, expect, it } from "vitest";
import { ipcErrorMessage } from "./ipc-error";

describe("ipcErrorMessage", () => {
  it("drops Electron's remote-method wrapper", () => {
    const error = new Error("Error invoking remote method 'credential:set': Error: Composio project API keys start with ak_");
    expect(ipcErrorMessage(error)).toBe("Composio project API keys start with ak_");
  });

  it("leaves other messages alone", () => {
    expect(ipcErrorMessage(new Error("Network down"))).toBe("Network down");
    expect(ipcErrorMessage("plain")).toBe("plain");
  });
});
