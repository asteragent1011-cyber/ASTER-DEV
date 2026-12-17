// "ASTER Dev": the release app under its own identity, so both can be installed
// and open at once. electron/app-channel.mjs holds what differs at run time.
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
  extraMetadata: { name: "openmausbot-dev", asterChannel: id },
  mac: { ...release.mac, icon: "build/icon-dev.icns" },
  dmg: { ...release.dmg, title: displayName, artifactName },
};
