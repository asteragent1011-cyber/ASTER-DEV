// The updater for builds Squirrel.Mac cannot update (see update-fallback.mjs):
// the same check / download / install verbs and state shape as the
// electron-updater coordinator, so the banner, the sidebar entry and
// Settings drive it unchanged.
//
//   installMode "dmg": available → downloading (percent) → downloaded
//                      (dmgPath) → install opens the dmg
import { downloadsPath, latestRelease, newerDmg } from "./update-fallback.mjs";

export function createManualUpdater({
  setState,
  currentVersion,
  arch,
  fetchImpl = fetch,
  download,
  openPath,
  log = () => {},
}) {
  let offer = null;
  let busy = null;

  async function check(manual = false) {
    if (busy) return;
    busy = "check";
    if (manual) setState({ status: "checking", message: "Checking GitHub…", installMode: undefined, step: undefined });
    try {
      let release = null;
      try {
        release = await latestRelease({ fetchImpl });
      } catch (error) {
        log(`release check failed: ${error.message}`);
      }
      const dmg = newerDmg(release, currentVersion, arch);
      if (dmg) {
        offer = { kind: "dmg", ...dmg };
        setState({ status: "available", version: dmg.version, installMode: "dmg", message: undefined, percent: undefined });
        return;
      }
      offer = null;
      setState({ status: "idle", installMode: undefined, message: undefined, ...(manual ? { checkedAt: Date.now() } : {}) });
    } catch (error) {
      setState(manual ? { status: "error", message: error.message } : { status: "idle" });
    } finally {
      busy = null;
    }
  }

  async function startDownload() {
    if (busy || !offer) return;
    busy = "download";
    try {
      setState({ status: "downloading", version: offer.version, percent: undefined, message: undefined });
      const dest = downloadsPath(offer.name);
      let last = -1;
      await download({
        url: offer.url,
        dest,
        expectedSize: offer.size,
        fetchImpl,
        onProgress: (percent) => {
          const rounded = Math.floor(percent);
          if (rounded === last) return;
          last = rounded;
          setState({ status: "downloading", percent });
        },
      });
      offer = { ...offer, path: dest };
      setState({ status: "downloaded", dmgPath: dest, percent: 100, message: "Update downloaded — drag ASTER to Applications" });
      // Open it straight away: macOS mounts the dmg and shows the window.
      await openPath(dest);
    } catch (error) {
      log(`update failed: ${error.stack ?? error.message}`);
      setState({ status: "error", message: error.message, retryable: true });
    } finally {
      busy = null;
    }
  }

  async function install() {
    if (offer?.path) await openPath(offer.path);
  }

  return { check, download: startDownload, install, current: () => offer };
}
