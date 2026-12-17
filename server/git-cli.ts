// Whether this machine has a git that can be run in the background.
//
// On a Mac without Apple's Command Line Tools, /usr/bin/git is a stand-in:
// running it, even for `--version`, opens Apple's "install developer tools"
// window. Nothing ASTER runs on its own may do that, so the stand-in is
// recognised without starting it.
import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

const APPLE_GIT = "/usr/bin/git";

function succeeds(file: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 5_000 }, (error) => resolve(!error));
  });
}

function firstOnPath(name: string, path: string): string | null {
  for (const dir of path.split(delimiter)) {
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch { /* not in this folder */ }
  }
  return null;
}

/** One uncached look. `run` and `path` are parameters for tests. */
export async function probeGit(run = succeeds, path = process.env.PATH ?? "", platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (platform === "darwin" && firstOnPath("git", path) === APPLE_GIT && !(await run("/usr/bin/xcode-select", ["-p"]))) return false;
  return run("git", ["--version"]);
}

let probe: Promise<boolean> | null = null;

/** Ask before every background git command. A found git is remembered; a
 * missing one is looked for again, so installing it needs no restart. */
export function gitAvailable(): Promise<boolean> {
  probe ??= probeGit().then((found) => {
    if (!found) probe = null;
    return found;
  });
  return probe;
}
