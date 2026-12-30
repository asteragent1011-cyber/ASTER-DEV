// Stage the ASTER IDE's native pieces for packaging. The packaged app ships
// no node_modules, so electron-builder copies dist-native/ide/<target>/ into
// Resources/ide-native:
//   node-pty/  package.json + lib/ + prebuilds/<target>/  (the terminal,
//              loaded by Electron main; N-API, so one build fits every
//              Electron version)
//   rg[.exe]   ripgrep for project search (the server finds it through
//              ASTER_RG_PATH)
// Both are optional at runtime — terminals fall back to pipes, search to a
// Node walker — so a missing piece warns instead of failing the build, but
// the target folder always exists for electron-builder.
// Usage: node scripts/prepare-ide-natives.mjs [--current]
import { chmodSync, cpSync, existsSync, mkdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

export function targetsForHost(platform = process.platform, arch = process.arch, current = false) {
  if (current) return [`${platform}-${arch}`];
  if (platform === "darwin") return ["darwin-arm64", "darwin-x64"];
  if (platform === "win32") return ["win32-x64"];
  return [`${platform}-${arch}`];
}

/** node-pty's runtime files: no sources, tests or source maps. */
export function keepPtyFile(relative) {
  const path = relative.replaceAll("\\", "/");
  if (path.endsWith(".map") || path.endsWith(".pdb")) return false;
  if (path.endsWith(".test.js")) return false;
  return true;
}

function copyTree(from, to) {
  cpSync(from, to, { recursive: true, filter: (source) => statSync(source).isDirectory() || keepPtyFile(source) });
}

export function stageTarget(target, { root = repo, out = join(root, "dist-native", "ide"), hostTarget = `${process.platform}-${process.arch}`, log = console } = {}) {
  const require = createRequire(join(root, "package.json"));
  const dest = join(out, target);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const staged = { pty: false, rg: false };

  let ptyDir = null;
  try { ptyDir = dirname(require.resolve("node-pty/package.json")); } catch { /* optional dependency missing */ }
  const prebuilt = ptyDir && join(ptyDir, "prebuilds", target);
  const builtRelease = ptyDir && target === hostTarget ? join(ptyDir, "build", "Release") : null;
  const ptySource = prebuilt && existsSync(join(prebuilt, "pty.node"))
    ? { dir: prebuilt, rel: join("prebuilds", target) }
    : builtRelease && existsSync(join(builtRelease, "pty.node"))
      ? { dir: builtRelease, rel: join("build", "Release") }
      : null;
  if (ptySource) {
    const ptyOut = join(dest, "node-pty");
    mkdirSync(ptyOut, { recursive: true });
    cpSync(join(ptyDir, "package.json"), join(ptyOut, "package.json"));
    copyTree(join(ptyDir, "lib"), join(ptyOut, "lib"));
    copyTree(ptySource.dir, join(ptyOut, ptySource.rel));
    cpSync(join(ptyDir, "LICENSE"), join(ptyOut, "LICENSE"));
    const helper = join(ptyOut, ptySource.rel, "spawn-helper");
    if (existsSync(helper)) chmodSync(helper, 0o755);
    staged.pty = true;
  } else {
    log.warn(`[ide-natives] no node-pty prebuild or build/Release binary for ${target}: terminals will run in limited (pipe) mode`);
  }

  const binary = target.startsWith("win32") ? "rg.exe" : "rg";
  let rg = null;
  try {
    // the platform binaries are @vscode/ripgrep's own optional dependencies:
    // resolve them from its real (pnpm store) folder
    const fromRipgrep = createRequire(join(realpathSync(join(root, "node_modules", "@vscode", "ripgrep")), "package.json"));
    rg = fromRipgrep.resolve(`@vscode/ripgrep-${target}/bin/${binary}`);
  } catch { /* not installed for this target */ }
  if (rg && existsSync(rg)) {
    cpSync(rg, join(dest, binary));
    if (binary === "rg") chmodSync(join(dest, binary), 0o755);
    staged.rg = true;
  } else {
    log.warn(`[ide-natives] no ripgrep for ${target}: project search will use the slower built-in walker`);
  }
  return staged;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const current = process.argv.includes("--current");
  for (const target of targetsForHost(process.platform, process.arch, current)) {
    const staged = stageTarget(target);
    console.log(`[ide-natives] ${target}: node-pty ${staged.pty ? "staged" : "missing"}, ripgrep ${staged.rg ? "staged" : "missing"}`);
  }
}
