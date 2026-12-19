import { useCallback, useEffect, useState } from "react";
import { ipcErrorMessage } from "./ipc-error";

// Renderer side of local profiles (electron/profiles.mjs). The desktop owns
// every profile operation; this module only talks to its bridge and turns
// its errors into sentences.
//
// Switching never resets this window's store in place: the desktop stops the
// outgoing profile's server, starts the next one, and opens a new window in
// that profile's own session partition (its own localStorage, drafts and
// caches), then closes this one. The new window hydrates from the new server
// from scratch, so no state of the outgoing profile can survive the switch.

export function profilesBridge(): DesktopProfilesBridge | null {
  return typeof window === "undefined" ? null : window.ogb?.profiles ?? null;
}

/** Electron prefixes errors thrown in the main process with the channel. */
export function profileErrorMessage(error: unknown): string {
  return ipcErrorMessage(error ?? "").trim() || "Something went wrong";
}

/** The open profile first, then the rest by creation. */
export function orderedProfiles(state: DesktopProfilesState | null): DesktopProfile[] {
  if (!state) return [];
  return [...state.profiles].sort((a, b) =>
    a.active !== b.active ? (a.active ? -1 : 1) : a.createdAt.localeCompare(b.createdAt));
}

export function profileInitial(name: string): string {
  return (Array.from(name.trim())[0] ?? "?").toUpperCase();
}

/** A profile PIN follows electron/profiles.mjs PIN_PATTERN: 4 to 6 digits.
 * Empty means "no PIN" and is not a problem. */
export function pinProblem(pin: string): "digits" | "short" | "long" | null {
  if (pin.length === 0) return null;
  if (!/^\d+$/.test(pin)) return "digits";
  if (pin.length < 4) return "short";
  if (pin.length > 6) return "long";
  return null;
}

/** What a PIN field keeps of what was typed or pasted: digits, at most six. */
export function pinInput(value: string): string {
  return value.replace(/\D/g, "").slice(0, 6);
}

/** The desktop's profiles, loaded once per mount, or null outside the
 * desktop app (no bridge) and while loading. */
export function useDesktopProfiles(): [DesktopProfilesState | null, () => Promise<void>] {
  const [state, setState] = useState<DesktopProfilesState | null>(null);
  const refresh = useCallback(async () => {
    const bridge = profilesBridge();
    if (!bridge) return;
    try {
      setState(await bridge.list());
    } catch {
      setState(null);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return [state, refresh];
}

/** Whether the account menu offers "Switch account": the desktop app with
 * profiles on, not pinned to one folder. */
export function canSwitchAccount(state: DesktopProfilesState | null): state is DesktopProfilesState {
  return Boolean(state?.enabled);
}

export function activeProfile(state: DesktopProfilesState | null): DesktopProfile | null {
  return state?.profiles.find(profile => profile.active) ?? null;
}

/** Ask the desktop to switch. A locked profile needs its passcode first; a
 * wrong one rejects and leaves everything as it was. */
export async function switchProfile(
  bridge: DesktopProfilesBridge,
  profile: Pick<DesktopProfile, "id" | "locked">,
  passcode?: string,
): Promise<DesktopProfilesState> {
  if (profile.locked && !passcode) throw new Error("Enter this profile's passcode");
  return bridge.switch(profile.id, profile.locked ? passcode : undefined);
}
