// Preset bots for New bot (server/presets.ts has the store and the rules).
// GET lists what New bot offers: the organization's presets first, then
// imported files', never one from a withdrawn release. DELETE removes an
// imported preset (the person's own click; no confirm step). Organization
// presets are Admin's to remove. Both are admin-scoped by default in
// server/request-auth.ts, like the New bot defaults: a preset adds skills
// and starter notes to the bot made from it.
//
// POST /api/room-presets/:id makes a whole room (server/room-presets.ts):
// its bots, the room they share and the folder it works in.
import { basename } from "node:path";

import { validateBotCwd } from "../bot-cwd.ts";
import { roomPreset, type RoomPreset } from "../room-presets.ts";
import { listBotPresets, ORG_PRESET_REMOVE_MESSAGE, PRESET_UNAVAILABLE_MESSAGE, type OrgInstallStatus, type PresetStore } from "../presets.ts";
import { PASS, type RouteHandler } from "./table.ts";

export interface CreatedRoom {
  room: { id: string; name: string };
  bots: Array<{ id: string; name: string }>;
}

export interface BotPresetRouteDeps {
  presets: Pick<PresetStore, "list" | "resolve" | "removeFilePreset">;
  /** The organization library's install statuses, read per request. */
  orgStatuses(): ReadonlyMap<string, OrgInstallStatus>;
  /** Create the preset's bots and their room; all of it or none of it. */
  createRoom(preset: RoomPreset, name: string, cwd: string | null): Promise<CreatedRoom>;
}

export function createBotPresetRoutes(deps: BotPresetRouteDeps): RouteHandler {
  return async ({ req, res, path, method, json, readBody }) => {
    if (path === "/api/bot-presets" && method === "GET") {
      return json(res, 200, { presets: listBotPresets(deps.presets, deps.orgStatuses()) });
    }
    const room = path.match(/^\/api\/room-presets\/([\w-]+)$/);
    if (room && method === "POST") {
      const preset = roomPreset(room[1]!);
      if (!preset) return json(res, 404, { error: "no such room preset" });
      const body = await readBody(req) as { cwd?: unknown } | null;
      const checked = validateBotCwd(body?.cwd ?? null);
      if (!checked.ok) return json(res, 400, { error: checked.error });
      const name = checked.cwd ? `${preset.name} · ${basename(checked.cwd)}`.slice(0, 100) : preset.name;
      return json(res, 201, await deps.createRoom(preset, name, checked.cwd));
    }
    const m = path.match(/^\/api\/bot-presets\/([\w-]+)$/);
    if (!m || method !== "DELETE") return PASS;
    const removed = deps.presets.removeFilePreset(m[1]!);
    if (removed === "not_found") return json(res, 404, { error: PRESET_UNAVAILABLE_MESSAGE });
    if (removed === "organization") return json(res, 409, { error: ORG_PRESET_REMOVE_MESSAGE });
    return json(res, 200, { ok: true });
  };
}
