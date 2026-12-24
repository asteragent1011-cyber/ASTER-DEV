// "ASTER Dev": the release app under its own identity, so both can be installed
// and open at once. Every Mac and Windows build from the source repo uses it
// unless ASTER_RELEASE_BUILD=1 (scripts/electron-builder.mjs). electron/app-channel.mjs
// holds what differs at run time.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { CHANNELS } from "./electron/app-channel.mjs";

const { protocols: _installLinks, ...release } = parse(readFileSync(new URL("electron-builder.yml", import.meta.url), "utf8"));
const { displayName, bundleId, id } = CHANNELS.dev;
const artifactName = "ASTER-Dev-${version}-${arch}.${ext}";

export default {
  ...release,
  appId: bundleId,
  productName: displayName,
  artifactName,
  publish: null,
  extraMetadata: { name: "aster-dev", asterChannel: id },
  mac: { ...release.mac, icon: "build/icon-dev.icns" },
  dmg: { ...release.dmg, title: displayName, artifactName },
  win: { ...release.win, icon: "build/icon-dev-1024.png" },
  nsis: { ...release.nsis, shortcutName: displayName, artifactName: "ASTER-Dev-Setup-${version}.${ext}" },
};
