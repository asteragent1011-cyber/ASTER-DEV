// Which ASTER this is. `pnpm package:dev` builds "ASTER Dev", a second app
// that runs beside the installed one, for trying changes and first launches.
// electron-builder.dev.mjs stamps asterChannel into its package.json; every
// other build, and a run from source, is the release channel.
//
// Its package name alone moves Electron's own folders (user data, logs,
// Keychain entry, single-instance lock). Everything ASTER itself would share
// with the installed app is listed here.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const CHANNELS = {
  release: {
    id: "release",
    displayName: "ASTER",
    bundleId: "com.openmausbot.app",
    // Electron's own folders and Keychain item before the app was renamed.
    legacyAppName: "openmausbot",
    icon: "app-icon.png",
    // The harness also takes the next port up for webhooks.
    serverPorts: [8799, 18799, 28799],
    companionPort: 8810,
    companionControlPort: 8811,
  },
  dev: {
    id: "dev",
    displayName: "ASTER Dev",
    bundleId: "com.openmausbot.app.dev",
    legacyAppName: "openmausbot-dev",
    icon: "app-icon-dev.png",
    serverPorts: [8899, 18899, 28899],
    companionPort: 8910,
    companionControlPort: 8911,
    dataDirName: ".aster-dev",
    companionDirName: ".aster-dev-companion",
  },
};

export function readChannel(packageFile) {
  return JSON.parse(readFileSync(packageFile, "utf8")).asterChannel === "dev" ? CHANNELS.dev : CHANNELS.release;
}

/** Settings this process and the servers it forks read to find their folders. */
export function channelEnvironment(channel, home) {
  return channel.dataDirName
    ? { ASTER_DATA_DIR_NAME: channel.dataDirName, ASTER_COMPANION_DIR: join(home, channel.companionDirName) }
    : {};
}

export const CHANNEL = readChannel(new URL("../package.json", import.meta.url));
