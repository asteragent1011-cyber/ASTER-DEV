import { execFile } from "node:child_process";
import { platform } from "./platform/index.mjs";

/** Resolve only after the launcher really spawns or reports an error. */
export function launch(executable, args, options, run = execFile) {
  return new Promise((resolve) => {
    let child;
    try {
      child = run(executable, args, options);
    } catch {
      resolve(false);
      return;
    }

    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (ok) child.unref?.();
      resolve(ok);
    };
    child.once("spawn", () => finish(true));
    child.once("error", () => finish(false));
  });
}

/** Open a blank terminal (platform.terminal.openBlank says which). Installer
 * text is deliberately not accepted here, so renderer-controlled input can
 * never become a process argument. */
export function openBlankTerminal(run = execFile, terminal = platform.terminal) {
  return terminal.openBlank((executable, args, options) => launch(executable, args, options, run));
}
