// Kiro — AWS's agentic IDE, through its CLI's ACP server (`kiro-cli acp`,
// JSON-RPC over stdio; https://kiro.dev/docs/cli/acp/). The generic protocol
// runtime lives in acp/core.ts; this file is only Kiro's specifics.
//
// Sign-in is Kiro's own (`kiro-cli login`: Builder ID, Identity Center,
// Google or GitHub). ASTER never sees a Kiro credential.
//
// Per-profile isolation: a local profile's server points KIRO_HOME at
// DATA_DIR/engine-homes/kiro, which holds Kiro's sessions, settings and
// agents, so one profile's Kiro conversations are never in another's home.
// Kiro CLI keeps its sign-in outside KIRO_HOME (Application Support on
// macOS; verified with kiro-cli 3.3.0: `KIRO_HOME=<empty dir> kiro-cli
// whoami` is still signed in), so every profile uses the Mac's one Kiro login.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR, PROFILE_ID } from "../../config.ts";
import type { ModelCatalog } from "../../contracts.ts";
import { engineHome } from "../../engine-homes.ts";
import { execCli, killCliTree, spawnCli } from "../../procs.ts";
import { createAcpDriver, type AcpSupport } from "./core.ts";

const CLI = "kiro-cli";

/** The KIRO_HOME a profile's server gives Kiro, or null outside a profile. */
export function kiroHome(profileId: string | null = PROFILE_ID, dataDir = DATA_DIR): string | null {
  return profileId ? engineHome(dataDir, "kiro") : null;
}

/** What to run to sign in: the Mac's one Kiro login, for every profile. */
export function kiroSignInCommand(): string {
  return `${CLI} login`;
}

/** Whether `kiro-cli whoami --format json` describes a signed-in account.
 * Kiro CLI 3.3.0 prints {"accountType":"SocialGoogle","provider":"Google",
 * "email":…}; Builder ID / Identity Center logins carry other fields. Any
 * account field counts; an empty or non-JSON answer with exit code 0 still
 * counts when it says something (older CLIs print plain text). Nothing from
 * the answer is kept or logged. */
export function kiroWhoamiSignedIn(exitOk: boolean, stdout: string): boolean {
  if (!exitOk) return false;
  const text = stdout.trim();
  if (!text) return false;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const account = parsed as Record<string, unknown>;
    return ["email", "accountType", "provider", "userId", "startUrl", "username"].some((key) =>
      typeof account[key] === "string" && (account[key] as string).trim() !== "");
  } catch {
    return !/not\s+(?:logged|signed)\s+in/i.test(text);
  }
}

function whoami(cli: string, env: Record<string, string | undefined>): Promise<boolean> {
  return new Promise((resolve) => {
    execCli(cli, ["whoami", "--format", "json"], { timeout: 8_000, maxBuffer: 65_536, env: env as NodeJS.ProcessEnv },
      (error, stdout) => resolve(kiroWhoamiSignedIn(!error, stdout ?? "")));
  });
}

// Kiro's own selection until the account answers. Kiro CLI 3.x lists the
// plan's models per session (3.13.0: auto, claude-sonnet-4.5,
// claude-haiku-4.5, deepseek-3.2, minimax-m2.5, …). Which API it offers
// depends on the client: to ACP's clientInfo "openmausbot" (what this driver
// sends) it answers with `models.availableModels` and session/set_model;
// to any other client with a "model" config option and
// session/set_config_option. Both shapes are read; turns use set_model.
const AUTO = "auto";
const MODELS: ModelCatalog = {
  default: AUTO,
  options: [{ id: AUTO, label: "Auto (Kiro picks)" }],
};

/** The catalog a session offers (`models.availableModels`, or a "model"
 * config option), or null when it lists none (an older CLI). Auto keeps
 * its plain label and stays first. */
export function kiroModelsFromSession(result: unknown): ModelCatalog | null {
  const session = result as { models?: { availableModels?: unknown }; configOptions?: unknown } | null;
  const entries: Array<{ id: unknown; name: unknown }> = [];
  if (Array.isArray(session?.models?.availableModels)) {
    for (const model of session.models.availableModels as any[]) entries.push({ id: model?.modelId, name: model?.name });
  } else if (Array.isArray(session?.configOptions)) {
    const option = (session.configOptions as any[]).find((entry) => entry?.id === "model" && entry?.type === "select");
    const visit = (entry: any) => {
      if (Array.isArray(entry?.options)) entry.options.forEach(visit);
      else entries.push({ id: entry?.value, name: entry?.name });
    };
    if (Array.isArray(option?.options)) option.options.forEach(visit);
  }
  const options: ModelCatalog["options"] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : id;
    options.push({ id, label: id === AUTO ? MODELS.options[0]!.label : name });
  }
  if (!options.length) return null;
  options.sort((a, b) => Number(b.id === AUTO) - Number(a.id === AUTO));
  return { default: options.some((option) => option.id === AUTO) ? AUTO : options[0]!.id, options };
}

const PROBE_TIMEOUT_MS = 20_000;
/** How long to wait for models sent after session/new's answer. */
const LATE_MODELS_MS = 5_000;

/** Ask `kiro-cli acp` which models this account offers: one new session in
 * an empty folder, read, then deleted, so nothing lands in Kiro's list. */
export async function probeKiroModels(cli: string, env: Record<string, string | undefined>): Promise<ModelCatalog> {
  const cwd = mkdtempSync(join(tmpdir(), "aster-kiro-models-"));
  const child = spawnCli(cli, ["acp"], { env: env as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"] });
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  let nextId = 0;
  let buffer = "";
  // Kiro can answer session/new before its plan's models are loaded and send
  // them a moment later as a config_option_update (seen with 3.13.0).
  let lateCatalog!: { resolve: (catalog: ModelCatalog) => void; reject: (error: Error) => void; promise: Promise<ModelCatalog> };
  {
    let resolve!: (catalog: ModelCatalog) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<ModelCatalog>((done, fail) => { resolve = done; reject = fail; });
    promise.catch(() => undefined);
    lateCatalog = { resolve, reject, promise };
  }
  const failAll = (error: Error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
    lateCatalog.reject(error);
  };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message?.method === "session/update" && message.params?.update?.sessionUpdate === "config_option_update") {
        const late = kiroModelsFromSession({ configOptions: message.params.update.configOptions });
        if (late) lateCatalog.resolve(late);
        continue;
      }
      const waiter = typeof message?.id === "number" ? pending.get(message.id) : undefined;
      if (!waiter || ("method" in message)) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(String(message.error.message ?? "Kiro refused the request")));
      else waiter.resolve(message.result);
    }
  });
  child.stderr.resume();
  child.on("error", (error) => failAll(error));
  child.on("close", () => failAll(new Error("Kiro CLI exited before listing models")));
  const request = (method: string, params: unknown) => new Promise<any>((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
  const timer = setTimeout(() => failAll(new Error("Kiro CLI took too long to list models")), PROBE_TIMEOUT_MS);
  try {
    // No clientInfo: to that client Kiro lists the same models as a config
    // option and supports session/delete, so the probe leaves no session in
    // Kiro's list. (To clientInfo "openmausbot" it refuses the delete.)
    await request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } });
    const session = await request("session/new", { cwd, mcpServers: [] });
    const catalog = kiroModelsFromSession(session)
      ?? await Promise.race([lateCatalog.promise, new Promise<null>((done) => setTimeout(done, LATE_MODELS_MS, null))]);
    if (typeof session?.sessionId === "string") {
      await request("session/delete", { sessionId: session.sessionId }).catch(() => undefined);
    }
    if (!catalog) throw new Error("Kiro CLI listed no models (update Kiro CLI for model choice)");
    return catalog;
  } finally {
    clearTimeout(timer);
    await killCliTree(child).catch(() => false);
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** Pins a turn's model on Kiro's session (session/set_model). A model the
 * session's list leaves out is refused in plain words before Kiro is asked. */
export async function configureKiroModel({ request, sessionId, turn, sessionModels }: {
  request: (method: string, params: unknown) => Promise<unknown>;
  sessionId: string;
  turn: { model?: string };
  sessionModels: Array<{ modelId?: string }>;
}): Promise<void> {
  if (!turn.model) return;
  const offered = sessionModels.map((model) => model?.modelId).filter((id): id is string => typeof id === "string");
  if (offered.length && !offered.includes(turn.model)) {
    throw new Error(`Kiro does not offer ${turn.model} on this plan — choose another Kiro model for this bot`);
  }
  try {
    await request("session/set_model", { sessionId, modelId: turn.model });
  } catch (error) {
    throw new Error(`Kiro did not switch to ${turn.model}: ${(error as Error).message}. Update Kiro CLI if this keeps happening.`);
  }
}

const support: AcpSupport = {
  driverKind: "kiroAgent",
  displayName: "Kiro",
  models: MODELS,
  // Kiro CLI 3.13.0 lists the plan's models and accepts session/set_model only
  // for clientInfo "openmausbot"; to "aster" or any other name it lists none
  // and set_model fails with "Internal error". Keep the old name until Kiro
  // answers every client the same way.
  clientName: "openmausbot",
  defaultCli: CLI,
  nativeSource: "kiro.acp",
  loginNote: `Kiro CLI is not signed in — run \`${kiroSignInCommand()}\` in a terminal`,
  install: {
    command: {
      darwin: "curl -fsSL https://cli.kiro.dev/install | bash",
      linux: "curl -fsSL https://cli.kiro.dev/install | bash",
    },
    docsUrl: "https://kiro.dev/docs/cli/",
    signInCommand: kiroSignInCommand(),
  },
  spawnArgs: () => ["acp"],
  resolveModels: (env, config) => probeKiroModels(config.cli || CLI, env),
  configureSession: configureKiroModel,
  // Kiro's own login, inside its home; no provider keys ride along.
  credentialEnv: [],
  transformEnv: (env) => {
    const home = kiroHome();
    if (home) env.KIRO_HOME = home;
  },
  // Kiro offers its sign-in as an auth method only when signed out; that
  // flow cannot run inside a background ACP session. Ride the CLI's own
  // login instead: the pre-turn `whoami` check (isAuthenticated) already
  // stops a signed-out turn with the sign-in note. ("fail" here would refuse
  // every turn, signed in or not, since no method is ever picked.)
  pickAuthMethod: () => null,
  authFailure: "continue",
  isAuthenticated: (env, config) => whoami(config.cli || CLI, env),
  buildPromptText: (turn) => (turn.system ? `${turn.system}\n\n${turn.text}` : turn.text),
};

export const KiroAgentDriver = createAcpDriver(support);
