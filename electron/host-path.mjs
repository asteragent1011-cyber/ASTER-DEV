// A Finder-launched app inherits launchd's minimal PATH (/usr/bin:/bin:…),
// not the shell's, so CLIs installed in ~/.local/bin (claude, kiro-cli) or by
// Homebrew are invisible to it. The harness server augments PATH for its own
// engine spawns (server/env-path.ts); this gives the desktop process, and the
// server it forks, the same well-known install folders up front.
import { posix } from "node:path";

// Which folders is platform.paths.hostBinDirs; this puts the missing ones first.
export function withPosixDirs(current, wanted) {
  // POSIX rules for a POSIX PATH, whatever OS evaluates this (tests on Windows).
  const { delimiter } = posix;
  const parts = (current ?? "").split(delimiter).filter(Boolean);
  const missing = wanted.filter((dir) => !parts.includes(dir));
  return [...missing, ...parts].join(delimiter);
}
