// Build the Apple silicon release and publish it to the public ASTER-Main
// repository. Only the files named in releaseFiles() are uploaded; nothing is
// ever pushed, so ASTER-DEV's source and history stay where they are.
//
//   pnpm release:publish --dry-run      # build and verify, publish nothing
//   pnpm release:publish --draft        # upload, but let users see it later
//   pnpm release:publish --skip-build   # ship the build already in release-next/
//   pnpm release:publish --notes-file notes.md
//
// Release notes are written by hand: generated ones would quote commit
// messages. Windows adds its files to the same release (docs/WINDOWS_BUILD.md).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";
import { UPDATE_REPO } from "../electron/update-fallback.mjs";
import { appPath, assertShippable, buildMac, builtCommit, headCommit, OUTPUT_DIR, packageVersion } from "./package-dmg.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const REPO = `${UPDATE_REPO.owner}/${UPDATE_REPO.repo}`;
const ARCH = "arm64";

export function parseArgs(argv) {
  const options = { dryRun: false, draft: false, skipBuild: false, notesFile: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--dry-run") options.dryRun = true;
    else if (argv[i] === "--draft") options.draft = true;
    else if (argv[i] === "--skip-build") options.skipBuild = true;
    else if (argv[i] === "--notes-file" && argv[i + 1]) options.notesFile = resolve(argv[++i]);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return options;
}

/** Everything a Mac release uploads, and nothing else. */
export function releaseFiles(version) {
  const name = `ASTER-${version}-${ARCH}`;
  return [`${name}.dmg`, `${name}.dmg.blockmap`, `${name}.zip`, `${name}.zip.blockmap`, "latest-mac.yml"];
}

async function sha512(file) {
  const hash = createHash("sha512");
  await pipeline(createReadStream(file), hash);
  return hash.digest("base64");
}

/** The feed must describe exactly the dmg and zip beside it: the updater
 * rejects a download whose hash differs. */
export async function verifyFeed(directory, version) {
  const feed = parse(readFileSync(join(directory, "latest-mac.yml"), "utf8"));
  if (feed.version !== version) throw new Error(`latest-mac.yml is for ${feed.version}, not ${version}`);
  const expected = releaseFiles(version).filter((name) => /\.(dmg|zip)$/.test(name)).sort();
  const listed = feed.files.map((file) => file.url).sort();
  if (listed.join() !== expected.join()) throw new Error(`latest-mac.yml lists ${listed.join(", ")}; expected ${expected.join(", ")}`);
  for (const { url, size, sha512: digest } of feed.files) {
    const file = join(directory, url);
    if (statSync(file).size !== size || await sha512(file) !== digest) throw new Error(`${url} does not match latest-mac.yml`);
  }
}

export function releaseArgs({ version, directory, draft, notesFile }) {
  return [
    "release", "create", `v${version}`, "--repo", REPO, "--title", `ASTER ${version}`,
    ...(notesFile ? ["--notes-file", notesFile] : ["--notes", `ASTER ${version} for macOS (Apple silicon) and Windows.`]),
    ...(draft ? ["--draft"] : []),
    ...releaseFiles(version).map((name) => join(directory, name)),
  ];
}

function output(command, args) {
  return execFileSync(command, args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** The Windows build must come from the same commit, so it has to be clean
 * and on origin/main before anyone can download the Mac one. */
function assertPublishable(version) {
  output("git", ["fetch", "--quiet", "origin", "main"]);
  if (!output("git", ["branch", "--remotes", "--contains", "HEAD", "--list", "origin/main"])) {
    throw new Error("this commit is not on origin/main; push it first so Windows can build the same one");
  }
  const { isEmpty, visibility } = JSON.parse(output("gh", ["repo", "view", REPO, "--json", "isEmpty,visibility"]));
  if (visibility !== "PUBLIC") throw new Error(`${REPO} is ${visibility}; installed apps can only read public releases`);
  if (isEmpty) throw new Error(`${REPO} has no commits, so GitHub cannot tag a release; see "First release" in docs/releasing.md`);
  const existing = JSON.parse(output("gh", ["release", "list", "--repo", REPO, "--limit", "100", "--json", "tagName"]));
  if (existing.some(({ tagName }) => tagName === `v${version}`)) throw new Error(`v${version} already exists on ${REPO}; bump package.json first`);
}

async function assertReleaseBuild(directory, version) {
  for (const name of releaseFiles(version)) {
    if (!existsSync(join(directory, name))) throw new Error(`${join(directory, name)} is missing; run without --skip-build`);
  }
  const app = appPath(ARCH);
  const feed = parse(readFileSync(join(app, "Contents", "Resources", "app-update.yml"), "utf8"));
  if (`${feed.owner}/${feed.repo}` !== REPO) throw new Error(`the app looks for updates in ${feed.owner}/${feed.repo}, not ${REPO}`);
  const commit = builtCommit(app);
  if (commit !== headCommit()) throw new Error(`the build in ${OUTPUT_DIR}/ is from ${commit}, not the checked-out commit`);
  assertShippable(app);
  await verifyFeed(directory, version);
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const version = packageVersion();
  const directory = join(root, OUTPUT_DIR);
  if (output("git", ["status", "--porcelain", "--untracked-files=no"])) throw new Error("commit or discard your changes first: a release is built from a commit");
  if (!options.dryRun) assertPublishable(version);
  if (!options.skipBuild) buildMac({ arch: ARCH, targets: ["dmg", "zip"] });
  await assertReleaseBuild(directory, version);

  if (options.dryRun) {
    console.log(`\nDry run: nothing was published. Would upload to ${REPO}:\n  ${releaseFiles(version).join("\n  ")}`);
    return;
  }
  execFileSync("gh", releaseArgs({ version, directory, ...options }), { cwd: root, stdio: "inherit" });
  console.log(`\nASTER ${version} ${options.draft ? "drafted on" : "published to"} ${REPO}. Windows files still to add: docs/WINDOWS_BUILD.md`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
