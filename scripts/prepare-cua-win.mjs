// Stage the Windows CUA executable and native SDK outside ASAR.
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { createBackgroundExecutable } from "./cua-windows-background.mjs";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("prepare-cua-win requires Windows x64");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = promisify(execFile);
const stage = join(root, "dist-native", "cua-win32-x64");
const sdkEntry = fileURLToPath(import.meta.resolve("@trycua/cua-driver"));
const sdkRoot = realpathSync(join(dirname(sdkEntry), ".."));
const dependencyRoot = join(sdkRoot, "..", "..");
const sdkPackage = JSON.parse(await readFile(join(sdkRoot, "package.json"), "utf8"));
const expectedVersion = String(sdkPackage.version);

const release = {
  version: "0.28.2",
  file: "cua-driver-rs-0.28.2-windows-x86_64-binary.zip",
  sha256: "1f4bfceeab64cb7f56be7aad774c3dc2d2910d1427e4be1d79939c706e8029ba",
};

if (expectedVersion !== release.version) {
  throw new Error(
    `CUA SDK ${expectedVersion} has no pinned executable asset in prepare-cua-win.mjs; update the release checksum first`,
  );
}

async function binaryVersion(candidate) {
  return (await probeVersion(candidate)).version;
}

/** The version a cua-driver binary reports, and why not when it reports
 * none (the spawn error, or what it printed instead). */
async function probeVersion(candidate) {
  if (!candidate || !existsSync(candidate)) return { version: null, detail: `${candidate} does not exist` };
  try {
    const { stdout, stderr } = await run(candidate, ["--version"], { timeout: 15_000, windowsHide: true });
    const version = stdout.match(/cua-driver\s+([\d.]+)/)?.[1] ?? null;
    return { version, detail: version ? "" : `it printed ${JSON.stringify(`${stdout}${stderr}`.trim().slice(0, 200))}` };
  } catch (error) {
    return { version: null, detail: `${error?.code ?? ""} ${error?.message ?? error}`.trim().slice(0, 300) };
  }
}

// Windows Defender scans a freshly extracted executable and can refuse to
// start it for a few seconds (EBUSY / EPERM / "spawn UNKNOWN"); a cold first
// launch on a CI runner can also be slow. Ask again before giving up, and
// say what actually went wrong if it never answers.
async function settledVersion(candidate, { attempts = 8, delayMs = 1500 } = {}) {
  let last = { version: null, detail: "" };
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    last = await probeVersion(candidate);
    if (last.version) return last;
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return last;
}

async function officialBinary() {
  const cache = join(root, "node_modules", ".cache", "openmausbot", `cua-driver-${release.version}-win`);
  const cachedBinary = join(cache, "cua-driver.exe");
  if ((await binaryVersion(cachedBinary)) === expectedVersion) return cachedBinary;

  await rm(cache, { recursive: true, force: true });
  await mkdir(cache, { recursive: true });
  const url = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${release.version}/${release.file}`;
  console.log(`Downloading CUA Driver ${release.version} from the official release…`);
  const response = await fetch(url, {
    headers: { "user-agent": "OpenMausBot-packager" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`CUA Driver download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== release.sha256) {
    throw new Error(`CUA Driver checksum mismatch: expected ${release.sha256}, got ${digest}`);
  }
  const archive = join(cache, release.file);
  await writeFile(archive, bytes);
  const extraction = await extractZip(archive, cache);
  const probe = await settledVersion(cachedBinary);
  if (probe.version !== expectedVersion) {
    const why = probe.version ? `it reports ${probe.version}` : `${probe.detail}; ${extraction}; ${await extractionReport(cache)}`;
    throw new Error(`downloaded CUA Driver does not report version ${expectedVersion}: ${why}`);
  }
  return cachedBinary;
}

/** Unzip with Windows' own tar.exe (bsdtar, reads zip; on every Windows 10+
 * and Server 2019+). Expand-Archive is the fallback only: launched from a
 * PowerShell 7 step, Windows PowerShell inherits PowerShell 7's
 * PSModulePath and Expand-Archive can then extract nothing without failing,
 * which is what CI runners started doing in December 2026. Returns what the
 * extractor said, for the error message when the exe is still missing. */
async function extractZip(archive, destination) {
  const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const said = [];
  if (existsSync(tar)) {
    try {
      const { stdout, stderr } = await run(tar, ["-xf", archive, "-C", destination], { timeout: 60_000, windowsHide: true });
      said.push(`tar: ${`${stdout}${stderr}`.trim() || "ok"}`);
      if (existsSync(join(destination, "cua-driver.exe"))) return said.join("; ");
    } catch (error) {
      said.push(`tar failed: ${error?.message ?? error}`.slice(0, 300));
    }
  } else {
    said.push(`no ${tar}`);
  }
  const env = { ...process.env, OMB_CUA_ARCHIVE: archive, OMB_CUA_EXTRACT: destination };
  for (const key of Object.keys(env)) if (key.toLowerCase() === "psmodulepath") delete env[key];
  try {
    const { stdout, stderr } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath $env:OMB_CUA_ARCHIVE -DestinationPath $env:OMB_CUA_EXTRACT -Force"], {
      env,
      timeout: 60_000,
      windowsHide: true,
    });
    said.push(`Expand-Archive: ${`${stdout}${stderr}`.trim() || "ok"}`);
  } catch (error) {
    said.push(`Expand-Archive failed: ${error?.message ?? error}`.slice(0, 400));
  }
  return said.join("; ");
}

/** What the extraction actually left, and what Windows Defender says it
 * removed: the zip lists cua-driver.exe at its top level, so a missing exe
 * after a clean extract means something deleted it. */
async function extractionReport(cache) {
  let files = "unreadable";
  try { files = (await readdir(cache)).join(", ") || "nothing"; } catch { /* keep */ }
  let defender = "unavailable";
  try {
    const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Get-MpThreatDetection | Sort-Object InitialDetectionTime -Descending | Select-Object -First 5 | ForEach-Object { \"$($_.InitialDetectionTime) $($_.ThreatID) $($_.Resources -join ';')\" }"], {
      timeout: 30_000,
      windowsHide: true,
    });
    defender = stdout.trim() || "no detections";
  } catch (error) {
    defender = `query failed (${error?.message ?? error})`.slice(0, 200);
  }
  return `extracted: ${files}; Defender detections: ${defender}`;
}

let binary;
if (process.env.CUA_DRIVER_PATH) {
  const suppliedVersion = await binaryVersion(process.env.CUA_DRIVER_PATH);
  if (suppliedVersion !== expectedVersion) {
    throw new Error(
      `CUA_DRIVER_PATH must point to cua-driver ${expectedVersion}; found ${suppliedVersion ?? "an unreadable binary"}`,
    );
  }
  binary = process.env.CUA_DRIVER_PATH;
} else {
  const nativePackage = join(dependencyRoot, "@trycua", "cua-driver-win32-x64-msvc");
  if (!existsSync(nativePackage)) {
    throw new Error(
      `required CUA win32-x64 native package is missing — is pnpm.supportedArchitectures.cpu set in package.json?`,
    );
  }
  const candidate = join(realpathSync(nativePackage), "cua_driver.exe");
  if (!existsSync(candidate)) {
    binary = await officialBinary();
  } else {
    binary = candidate;
  }
}

if ((await binaryVersion(binary)) !== expectedVersion) {
  throw new Error(`CUA executable must match SDK ${expectedVersion}`);
}
const details = await stat(binary);
if (!details.isFile()) {
  throw new Error(`cua-driver is not a file: ${binary}`);
}

await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
await copyFile(binary, join(stage, "cua-driver.exe"));
await writeFile(join(stage, "cua-driver-background.exe"), createBackgroundExecutable(await readFile(binary)));

const nativeDir = join(stage, "cua-sdk", "native");
const winNativePackage = join(dependencyRoot, "@trycua", "cua-driver-win32-x64-msvc");
if (!existsSync(winNativePackage)) {
  throw new Error(
    `required CUA win32-x64 native package is missing`,
  );
}
await mkdir(nativeDir, { recursive: true });
await Promise.all([
  copyFile(join(realpathSync(winNativePackage), "cua_driver_sdk.dll"), join(nativeDir, "cua_driver_sdk.dll")),
  copyFile(join(realpathSync(winNativePackage), "cua_driver_node_runtime.node"), join(nativeDir, "cua_driver_node_runtime.node")),
]);

const bundle = join(stage, "cua-sdk", "cua-sdk.mjs");
await build({
  stdin: {
    contents: [
      'export { EmbeddedCuaDriverHost } from "@trycua/cua-driver/embedded";',
    ].join("\n"),
    resolveDir: root,
    sourcefile: "openmausbot-cua-entry.mjs",
    loader: "js",
  },
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  banner: {
    js: 'import { createRequire as __openmausbotCreateRequire } from "node:module"; const require = __openmausbotCreateRequire(import.meta.url);',
  },
  outfile: bundle,
  logLevel: "silent",
});
// Same redirect as prepare-cua.mjs: the SDK resolves its native library
// through @ubjs at runtime; patch the bundled resolver so
// OPENMAUSBOT_CUA_SDK_LIBRARY (set by electron/cua.mjs to the staged DLL)
// wins over the node_modules lookups that do not exist in the packaged app.
const bundledSource = await readFile(bundle, "utf8");
const resolverPattern = /function resolveLibPath\d*\(opts\) \{/g;
const resolvers = bundledSource.match(resolverPattern) ?? [];
if (resolvers.length !== 1) {
  throw new Error("could not patch the bundled CUA native-library resolver");
}
await writeFile(
  bundle,
  bundledSource.replace(
    resolverPattern,
    `${resolvers[0]}\n      if (process.env.OPENMAUSBOT_CUA_SDK_LIBRARY) return resolveOverride(opts.crateName, process.env.OPENMAUSBOT_CUA_SDK_LIBRARY);`,
  ),
);

console.log(`Staged CUA for win32-x64 from ${binary}`);
