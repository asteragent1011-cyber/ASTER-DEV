// What macOS and Linux do alike: POSIX file modes and O_NOFOLLOW. mac.mjs and
// linux.mjs spread these in; win.mjs has its own.
import * as nodeFs from "node:fs";
import { userInfo } from "node:os";

export function posixFiles(fs = nodeFs) {
  return {
    hasPosixModes: true,
    ownerUid: () => process.getuid?.() ?? userInfo().uid,
    // Refuses to open through a symlink planted where the file should be.
    noFollowFlag: fs.constants.O_NOFOLLOW ?? 0,
    restrictToOwner: (handle) => fs.fchmodSync(handle, 0o600),
    /** Writes a file only its owner can read, never through a symlink. */
    writePrivateFile: (path, content) => {
      const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW ?? 0);
      const handle = fs.openSync(path, flags, 0o600);
      try {
        fs.fchmodSync(handle, 0o600);
        fs.writeFileSync(handle, content, "utf8");
      } finally {
        fs.closeSync(handle);
      }
    },
  };
}

/** POSIX terminal and process behaviour; `loginShell` is the shell used when
 * neither ASTER_IDE_SHELL nor SHELL names one. */
export function posixTerminal(loginShell) {
  return {
    // The person's shell, started as a login shell so their PATH is theirs.
    defaultShell: (env) => ({ file: env.ASTER_IDE_SHELL || env.SHELL || loginShell, args: ["-l"] }),
    // Without a pty: an interactive shell on pipes.
    pipeShellArgs: () => ["-i"],
    // node-pty's helper must be executable; pnpm and some unpackers drop the bit.
    hasPtySpawnHelper: true,
    // The process group, so nothing the command started outlives it.
    killProcessTree: (child) => {
      try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
    },
    // A command a lent computer runs, in its own process group.
    sharedShell: (command) => ({ file: "/bin/sh", args: ["-c", command], detached: true }),
  };
}
