// Dictation engine choice and the on-device model, main-process side.
//
// Two engines serve every native speech session (composer voice mode, calls,
// push-to-talk) through electron/speech.mjs:
//   apple     ASTER Speech.app — Apple's recognizer (macOS 12+, any Mac)
//   parakeet  ASTER Dictation.app — NVIDIA Parakeet TDT v2 on the Neural
//             Engine via FluidAudio (Apple Silicon, macOS 14+), fully local
// Parakeet is used only once its model is on disk; until then, and on any
// Mac that cannot run it, sessions use Apple Speech. The ~450 MB model is
// downloaded on request into the app's data folder, shared by all profiles.
//
// "cleanup" runs electron/dictation-cleanup.mjs over every transcript line.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { platform } from "./platform/index.mjs";

import { dictationHelperBinary as devBinary, dictationHelperBundle as devBundle } from "./build-dictation-helper.mjs";

export const PARAKEET_MODEL_FOLDER = "parakeet-tdt-0.6b-v2";
/** What FluidAudio needs on disk for Parakeet v2 (AsrModels.modelsExist). */
export const PARAKEET_MODEL_FILES = ["Preprocessor.mlmodelc", "Encoder.mlmodelc", "Decoder.mlmodelc", "JointDecision.mlmodelc", "parakeet_vocab.json"];

export function dictationHelperBundlePath() {
  return app.isPackaged ? path.join(process.resourcesPath, "ASTER Dictation.app") : devBundle;
}
function dictationHelperBinaryPath() {
  return app.isPackaged
    ? path.join(dictationHelperBundlePath(), "Contents", "MacOS", "dictation-helper")
    : devBinary;
}

/** The folder FluidAudio is pointed at; it stores the repo folder by that name. */
export function parakeetModelDir(userData = app.getPath("userData")) {
  return path.join(userData, "speech-models", PARAKEET_MODEL_FOLDER);
}

export function parakeetModelInstalled(dir = parakeetModelDir()) {
  return PARAKEET_MODEL_FILES.every((file) => existsSync(path.join(dir, file)));
}

const DEFAULTS = Object.freeze({ engine: "apple", cleanup: true });

/** Settings file contents, normalized: unknown values fall back to defaults. */
export function normalizeDictationSettings(raw) {
  const value = raw && typeof raw === "object" ? raw : {};
  return {
    engine: value.engine === "parakeet" ? "parakeet" : "apple",
    cleanup: typeof value.cleanup === "boolean" ? value.cleanup : DEFAULTS.cleanup,
  };
}

const settingsPath = () => path.join(app.getPath("userData"), "dictation-settings.json");

export function readDictationSettings() {
  try {
    return normalizeDictationSettings(JSON.parse(readFileSync(settingsPath(), "utf8")));
  } catch {
    return { ...DEFAULTS };
  }
}

function writeDictationSettings(settings) {
  const file = settingsPath();
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(settings, null, 2));
  renameSync(tmp, file);
}

let download = null; // { progress, child }
let downloadError = null;
const listeners = new Set();

export function onDictationStatus(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  const status = dictationStatus();
  for (const listener of listeners) {
    try {
      listener(status);
    } catch {
      /* a closed window */
    }
  }
}

export function dictationStatus() {
  const settings = readDictationSettings();
  const unsupported = platform.speech.parakeetUnsupportedReason({
    arch: process.arch,
    darwinRelease: os.release(),
    helperPresent: existsSync(dictationHelperBinaryPath()),
  });
  const installed = !unsupported && parakeetModelInstalled();
  return {
    engine: settings.engine,
    cleanup: settings.cleanup,
    parakeet: {
      supported: !unsupported,
      ...(unsupported ? { reason: unsupported } : {}),
      installed,
      downloading: Boolean(download),
      ...(download ? { progress: download.progress } : {}),
      ...(downloadError ? { error: downloadError } : {}),
    },
    /** The engine the next session will actually use. */
    active: settings.engine === "parakeet" && installed ? "parakeet" : "apple",
  };
}

export function updateDictationSettings(patch) {
  const next = normalizeDictationSettings({ ...readDictationSettings(), ...(patch && typeof patch === "object" ? patch : {}) });
  writeDictationSettings(next);
  notify();
  return dictationStatus();
}

/** Download and compile the Parakeet model. Idempotent while one is running. */
export function downloadParakeetModel() {
  const status = dictationStatus();
  if (!status.parakeet.supported || download || status.parakeet.installed) return status;
  const dir = parakeetModelDir();
  mkdirSync(path.dirname(dir), { recursive: true });
  downloadError = null;
  // No microphone or speech API is touched in --prepare, so the binary runs
  // directly (no LaunchServices identity needed).
  const child = spawn(dictationHelperBinaryPath(), ["--models-dir", dir, "--prepare"], { stdio: ["ignore", "pipe", "ignore"] });
  download = { progress: 0, child };
  let buffered = "";
  let failure = null;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffered += chunk;
    let nl;
    while ((nl = buffered.indexOf("\n")) !== -1) {
      const line = buffered.slice(0, nl).trim();
      buffered = buffered.slice(nl + 1);
      try {
        const parsed = JSON.parse(line);
        if (typeof parsed.progress === "number" && download) {
          download.progress = Math.max(0, Math.min(1, parsed.progress));
          notify();
        }
        if (typeof parsed.error === "string") failure = parsed.error;
      } catch {
        /* noise */
      }
    }
  });
  const settle = (error) => {
    if (!download || download.child !== child) return;
    download = null;
    downloadError = parakeetModelInstalled() ? null : error ?? failure ?? "model-download-failed";
    notify();
  };
  child.on("close", (code) => settle(code === 0 ? null : undefined));
  child.on("error", () => settle("helper-start-failed"));
  notify();
  return dictationStatus();
}

/** What speech.mjs launches for the next session. */
export function speechEngineForSession() {
  const status = dictationStatus();
  return status.active === "parakeet"
    ? { engine: "parakeet", bundle: dictationHelperBundlePath(), args: ["--models-dir", parakeetModelDir()], cleanup: status.cleanup }
    : { engine: "apple", cleanup: status.cleanup };
}

export function stopModelDownload() {
  download?.child.kill();
}
