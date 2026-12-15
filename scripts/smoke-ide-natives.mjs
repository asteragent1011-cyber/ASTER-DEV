// Prove a packaged app's IDE natives work, not just that they exist: open a
// real pseudo-terminal with its node-pty and run a real search with its
// ripgrep. Both are optional at runtime (pipes, a Node walker), so a build
// without them looks healthy and quietly ships a worse IDE.
// Usage: node scripts/smoke-ide-natives.mjs --resources <Resources folder>
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const at = process.argv.indexOf("--resources");
if (at === -1 || !process.argv[at + 1]) throw new Error("usage: smoke-ide-natives.mjs --resources <folder>");
const natives = join(resolve(process.argv[at + 1]), "ide-native");
const windows = process.platform === "win32";
const work = mkdtempSync(join(tmpdir(), "aster-ide-natives-"));

async function terminalSays(marker) {
  const pty = createRequire(import.meta.url)(join(natives, "node-pty"));
  // the marker is computed by the shell, so an echo of the input can't pass
  const [file, args] = windows
    ? ["powershell.exe", ["-NoLogo", "-NoProfile", "-Command", `Write-Output ('${marker}-' + (6 * 7))`]]
    : ["/bin/sh", ["-c", `echo "${marker}-$((6 * 7))"`]];
  const term = pty.spawn(file, args, { cols: 80, rows: 24, cwd: work, env: process.env });
  let output = "";
  await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`the terminal never answered; it printed ${JSON.stringify(output.slice(0, 400))}`)), 30_000);
    term.onData((data) => {
      output += data;
      if (output.includes(`${marker}-42`)) { clearTimeout(timer); done(); }
    });
  });
}

let failed = false;
try {
  await terminalSays("aster-pty");
  console.log("packaged node-pty opened a terminal ✓");
  writeFileSync(join(work, "sample.txt"), "needle in the haystack\n");
  const found = execFileSync(join(natives, windows ? "rg.exe" : "rg"), ["--json", "needle", work], { encoding: "utf8", timeout: 30_000 });
  if (!found.includes('"type":"match"')) throw new Error("packaged ripgrep found no match");
  console.log("packaged ripgrep searched a folder ✓");
} catch (error) {
  failed = true;
  console.error(`IDE natives smoke failed (${natives}): ${error?.stack ?? error}`);
}
try { rmSync(work, { recursive: true, force: true }); } catch { /* the shell may still hold its folder on Windows */ }
// node-pty keeps handles open after the shell exits
process.exit(failed ? 1 : 0);
