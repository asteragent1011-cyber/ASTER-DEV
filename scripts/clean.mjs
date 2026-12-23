import { rm } from "node:fs/promises";

const generatedPaths = [
  "dist",
  "dist-electron",
  "dist-native",
  "dist-server",
  "release",
  "electron/resources/speech-helper",
  "electron/resources/ASTER Speech.app",
  "electron/resources/ASTER Dictation.app",
  "electron/dictation-helper/.build",
  "electron/resources/ASTER Speech.app",
];

await Promise.all(
  generatedPaths.map((path) => rm(path, { recursive: true, force: true })),
);
