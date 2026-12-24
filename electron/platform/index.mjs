// The one place the desktop shell asks which OS it runs on. Everything that
// differs between macOS, Windows and Linux is a member of `platform`; shared
// files call it instead of reading process.platform. See README.md.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createLinuxPlatform } from "./linux.mjs";
import { createMacPlatform } from "./mac.mjs";
import { createWindowsPlatform } from "./win.mjs";

export const PLATFORM_FACTORIES = Object.freeze({
  darwin: createMacPlatform,
  win32: createWindowsPlatform,
  linux: createLinuxPlatform,
});

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const member of Object.values(value)) deepFreeze(member);
  }
  return value;
}

// The real machine. Read lazily: process.resourcesPath exists only inside
// Electron, and tests build the modules without it.
export const SYSTEM = Object.freeze({
  execFile,
  execFileSync,
  env: () => process.env,
  exePath: () => process.execPath,
  resourcesPath: () => process.resourcesPath,
  readMarker: (file) => (existsSync(file) ? readFileSync(file, "utf8") : null),
});

/** Builds the module for `id`. Electron ships for these three only; any other
 * Unix gets the Linux module, the closest fit. */
export function selectPlatform(id = process.platform, system = SYSTEM) {
  const factory = PLATFORM_FACTORIES[id] ?? createLinuxPlatform;
  return deepFreeze(factory(system));
}

export const platform = selectPlatform();
