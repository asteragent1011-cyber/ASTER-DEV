// What macOS and Linux do alike: POSIX file modes and O_NOFOLLOW. mac.mjs and
// linux.mjs spread these in; win.mjs has its own.
import * as nodeFs from "node:fs";

export function posixFiles(fs = nodeFs) {
  return {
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
