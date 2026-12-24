// Build a shareable macOS .dmg for THIS Mac's architecture and prove nothing
// personal rode along.
//
//   pnpm package:dmg            # "ASTER Dev" for this Mac's arch, installable beside ASTER
//   pnpm package:dmg --arch x64
//   pnpm package:dmg --release  # ASTER itself (also ASTER_RELEASE_BUILD=1)
//
// A build from the source repo is ASTER Dev unless the release is asked for:
// scripts/publish-release.mjs builds ASTER through buildMac directly.
//
// Unlike `pnpm package:mac` (the release build: arm64 + x64, dmg + zip into
// release/), this is the local one-arch build: it stages only this arch's
// CUA tree, builds an arm64-only speech helper on Apple silicon (Command Line
// Tools 27 ships no x86_64 Swift compatibility libraries), and writes
// release-next/ASTER-<version>-<arch>.dmg. Afterwards it audits the packaged
// app: no .env, Supabase config, credentials, profile registry or
// ~/.aster data may be inside, and the asar is checked file by file.
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEV_CONFIG, DEV_OUTPUT_DIR, isReleaseBuild } from "./electron-builder.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
export const OUTPUT_DIR = "release-next";

/** The two apps this builds. ASTER Dev has its own folder, so it can never be
 * mistaken for a build to publish. */
const RELEASE_APP = { name: "ASTER", artifact: "ASTER", outputDir: OUTPUT_DIR };
const DEV_APP = { name: "ASTER Dev", artifact: "ASTER-Dev", outputDir: DEV_OUTPUT_DIR, config: DEV_CONFIG };

/** File names that must never ship: local secrets, per-person data, and
 * source maps or tests, which would publish source from a private repo. */
const FORBIDDEN_NAMES = [
  /^\.env(\..+)?$/,
  /^supabase\.json$/,
  /^credentials\.bin$/,
  /^profiles\.json$/,
  /^bots\.json$/,
  /^groups\.json$/,
  /^messages\.db(-wal|-shm)?$/,
  /^retell-bridge\.json$/,
  /^mcp-oauth\.json$/,
  /\.map$/,
  /\.(node-)?test\.[cm]?[jt]sx?$/,
];
/** Folder names that only exist in someone's data directory. */
const FORBIDDEN_DIRS = [/^\.aster$/, /^\.openmausbot$/, /^engine-homes$/];

export function parseArgs(argv, { arch = process.arch, env = process.env } = {}) {
  let chosen = arch;
  let product = isReleaseBuild(env) ? RELEASE_APP : DEV_APP;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--arch") chosen = argv[++i];
    else if (argv[i].startsWith("--arch=")) chosen = argv[i].slice("--arch=".length);
    else if (argv[i] === "--dev") product = DEV_APP;
    else if (argv[i] === "--release") product = RELEASE_APP;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (chosen !== "arm64" && chosen !== "x64") throw new Error(`--arch must be arm64 or x64, got ${JSON.stringify(chosen)}`);
  return { arch: chosen, product };
}

/** The environment for a one-arch local build. */
export function buildEnv(arch, base = process.env) {
  const env = { ...base, ASTER_CUA_ARCHES: arch, ASTER_CUA_ARCHES_PARTIAL: "1" };
  if (arch === "arm64") env.ASTER_SPEECH_HELPER_ARCHS = "arm64";
  return env;
}

/** Whether this Mac can sign for distribution. Without a Developer ID the
 * app must still be sealed: a bundle with only Electron's linker signature
 * reads as "damaged" once downloaded, while an ad-hoc sealed one gets the
 * ordinary "unverified developer" prompt that Open Anyway clears. */
export function hasDeveloperId(identities) {
  return /"Developer ID Application:/.test(identities);
}

export function builderArgs(arch, { targets = ["dmg"], developerId, commit = null, product = RELEASE_APP }) {
  const args = ["exec", "electron-builder", "--mac", ...targets, `--${arch}`, "--publish", "never", `-c.directories.output=${product.outputDir}`];
  if (product.config) args.push("--config", product.config);
  // The in-app updater compares this with origin/main to tell whether a
  // build from the local clone would bring anything new.
  if (commit) args.push(`-c.extraMetadata.asterBuildCommit=${commit}`);
  if (!developerId) args.push("-c.mac.identity=-", "-c.dmg.sign=false");
  return args;
}

export function headCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

function codesigningIdentities() {
  try {
    return execFileSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  } catch {
    return "";
  }
}

export function dmgPath(version, arch, base = root, product = RELEASE_APP) {
  return join(base, product.outputDir, `${product.artifact}-${version}-${arch}.dmg`);
}

export function appPath(arch, base = root, product = RELEASE_APP) {
  return join(base, product.outputDir, arch === "arm64" ? "mac-arm64" : "mac", `${product.name}.app`);
}

/** Names that would leak secrets, personal data or source, as paths relative to the
 * scanned root. `paths` uses "/" separators. */
export function forbiddenPaths(paths) {
  const hits = [];
  for (const path of paths) {
    const parts = path.split("/").filter(Boolean);
    const name = parts.at(-1) ?? "";
    if (FORBIDDEN_NAMES.some((pattern) => pattern.test(name))) hits.push(path);
    else if (parts.slice(0, -1).some((part) => FORBIDDEN_DIRS.some((pattern) => pattern.test(part)))) hits.push(path);
    else if (FORBIDDEN_DIRS.some((pattern) => pattern.test(name))) hits.push(path);
  }
  return hits;
}

/** Open an asar archive and read its JSON header (uint32 pickle size, uint32
 * header size, uint32 payload size, uint32 string length, then the JSON).
 * File contents start after the header. No dependency on @electron/asar. */
function withAsar(file, use) {
  const fd = openSync(file, "r");
  try {
    const read = (length, position) => {
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, position);
      return buffer;
    };
    const head = read(16, 0);
    const header = JSON.parse(read(head.readUInt32LE(12), 16).toString("utf8"));
    return use(header, ({ size, offset }) => read(size, 8 + head.readUInt32LE(4) + Number(offset)));
  } finally {
    closeSync(fd);
  }
}

/** Every file path inside an asar archive. */
export function asarFiles(file) {
  return withAsar(file, (header) => listAsarEntries(header));
}

/** The commit a built app was stamped with, or null. */
export function builtCommit(app) {
  return withAsar(join(app, "Contents", "Resources", "app.asar"), (header, contents) =>
    JSON.parse(contents(header.files["package.json"]).toString("utf8")).asterBuildCommit ?? null);
}

export function listAsarEntries(header, prefix = "") {
  const out = [];
  for (const [name, entry] of Object.entries(header.files ?? {})) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (entry && typeof entry === "object" && "files" in entry) out.push(`${path}/`, ...listAsarEntries(entry, path));
    else out.push(path);
  }
  return out;
}

function walk(directory, base = directory) {
  const out = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name);
    const path = relative(base, full).split(sep).join("/");
    if (entry.isDirectory()) out.push(`${path}/`, ...walk(full, base));
    else out.push(path);
  }
  return out;
}

/** Audit a built ASTER.app. Returns the offending paths (empty = clean). */
export function auditApp(app) {
  const files = walk(app);
  const hits = forbiddenPaths(files.map((path) => path.replace(/\/$/, "")));
  for (const path of files) {
    if (!path.endsWith(".asar")) continue;
    const inside = asarFiles(join(app, path)).map((entry) => entry.replace(/\/$/, ""));
    hits.push(...forbiddenPaths(inside).map((entry) => `${path}:${entry}`));
  }
  return [...new Set(hits)];
}

/** Files that mention the builder's home folder, which carries their user
 * name. Compilers leave it in debug info. */
export function filesNamingHome(app, home = homedir()) {
  return walk(app).filter((path) => {
    if (path.endsWith("/")) return false;
    const full = join(app, path);
    return lstatSync(full).isFile() && readFileSync(full).includes(home);
  });
}

/** The whole bundle must carry a valid signature covering its resources, or
 * Gatekeeper calls the download damaged. */
function verifySeal(app) {
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
}

export function assertShippable(app) {
  verifySeal(app);
  const leaks = auditApp(app);
  if (leaks.length) throw new Error(`refusing to ship: personal, secret or source files inside ASTER.app:\n  ${leaks.join("\n  ")}`);
  const named = filesNamingHome(app);
  if (named.length) throw new Error(`refusing to ship: these files contain this computer's home folder path:\n  ${named.join("\n  ")}`);
}

function run(command, args, env) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  execFileSync(command, args, { cwd: root, env, stdio: "inherit" });
}

export function packageVersion() {
  return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
}

/** Build, seal and audit the app; `targets` are electron-builder's. */
export function buildMac({ arch, targets = ["dmg"], product = RELEASE_APP }) {
  if (process.platform !== "darwin") throw new Error("a macOS disk image must be built on a Mac");
  const env = buildEnv(arch);
  const version = packageVersion();

  run("pnpm", ["package:prepare"], env);
  run("pnpm", ["build:speech"], env);
  run("pnpm", ["build:dictation"], env);
  run("pnpm", ["build:cua"], env);
  const developerId = hasDeveloperId(codesigningIdentities());
  if (!developerId) console.log("\nNo Developer ID certificate: sealing the app with an ad-hoc signature (friends use Open Anyway).");
  run("pnpm", builderArgs(arch, { targets, developerId, commit: headCommit(), product }), env);

  const app = appPath(arch, root, product);
  const dmg = dmgPath(version, arch, root, product);
  if (!existsSync(app)) throw new Error(`electron-builder finished but ${app} is missing`);
  if (!existsSync(dmg)) throw new Error(`electron-builder finished but ${dmg} is missing`);
  assertShippable(app);
  const megabytes = (statSync(dmg).size / 1024 / 1024).toFixed(0);
  console.log(`\n${product.name} ${version} (${arch}) → ${dmg} (${megabytes} MB); contents audit clean`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) buildMac(parseArgs(process.argv.slice(2)));
