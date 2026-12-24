// Updates for builds Squirrel.Mac cannot update in place.
//
// Squirrel.Mac only accepts an update whose code signature satisfies the
// running app's designated requirement. A Developer ID build has a stable
// one; an ad-hoc build's requirement is its own cdhash, which every new build
// changes, so an in-place update of an unsigned ASTER can never succeed.
// Those builds update from the release instead: when the newest GitHub release
// of asteragent1011-cyber/ASTER-Main is newer than this app and carries
// ASTER-<version>-<arch>.dmg, download it to ~/Downloads with progress, then
// open it (macOS mounts it and shows the drag-to-Applications window). A
// clone of the source repo never updates the installed app: a build from it
// is ASTER Dev.
//
// Everything that touches the network or the file system is injected, so the
// decisions are unit tested (electron/update-fallback.test.mjs) without any
// of them.
import { createWriteStream, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Public, binaries only; electron-builder.yml names the same repo. */
export const UPDATE_REPO = { owner: "asteragent1011-cyber", repo: "ASTER-Main" };

// ── versions & releases ────────────────────────────────────────────────

/** Numeric semver compare; prerelease tags sort before the release. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre = ""] = String(v).replace(/^v/i, "").split("-", 2);
    return { parts: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (left.parts[i] ?? 0) - (right.parts[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre < right.pre ? -1 : 1;
}

export function dmgAssetName(version, arch) {
  return `ASTER-${String(version).replace(/^v/i, "")}-${arch}.dmg`;
}

/** The newest published release, or null when there is none (a fresh repo
 * and a private one both answer 404 to an anonymous client). */
export async function latestRelease({ fetchImpl = fetch, repo = UPDATE_REPO } = {}) {
  const response = await fetchImpl(`https://api.github.com/repos/${repo.owner}/${repo.repo}/releases/latest`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "ASTER-updater" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for the latest release`);
  const body = await response.json();
  return {
    version: String(body.tag_name ?? "").replace(/^v/i, ""),
    assets: Array.isArray(body.assets)
      ? body.assets.map((asset) => ({ name: asset.name, url: asset.browser_download_url, size: asset.size }))
      : [],
  };
}

/** The dmg to offer, or null when the release is not newer or has none for
 * this architecture. */
export function newerDmg(release, currentVersion, arch) {
  if (!release?.version || compareVersions(release.version, currentVersion) <= 0) return null;
  const name = dmgAssetName(release.version, arch);
  const asset = release.assets.find((candidate) => candidate.name === name);
  return asset ? { version: release.version, name, url: asset.url, size: asset.size } : null;
}

/** Stream a download to `dest` through a `.part` file, so a cut-off
 * transfer never leaves something that looks like a finished dmg. */
export async function downloadToFile({ url, dest, onProgress = () => {}, fetchImpl = fetch, expectedSize }) {
  const response = await fetchImpl(url, { headers: { "user-agent": "ASTER-updater" }, redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || expectedSize || 0;
  const partial = `${dest}.part`;
  const out = createWriteStream(partial);
  let received = 0;
  try {
    for await (const chunk of response.body) {
      received += chunk.length;
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
      if (total) onProgress(Math.min(100, (received / total) * 100));
    }
    await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  } catch (error) {
    out.destroy();
    rmSync(partial, { force: true });
    throw error;
  }
  if (total && received !== total) {
    rmSync(partial, { force: true });
    throw new Error(`download incomplete: ${received} of ${total} bytes`);
  }
  renameSync(partial, dest);
  return dest;
}

export function downloadsPath(name, home = homedir()) {
  return join(home, "Downloads", name);
}

// ── signing ────────────────────────────────────────────────────────────

/** From `codesign -dv --verbose=2 <app>` (it writes to stderr). */
export function isDeveloperIdSigned(codesignOutput) {
  return /^Authority=Developer ID Application:/m.test(codesignOutput ?? "");
}
