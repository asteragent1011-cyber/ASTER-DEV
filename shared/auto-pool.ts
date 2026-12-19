// Auto model: the pool of models a person checked, and what each is good at.
// The server's router (server/auto-model.ts) picks from this list and nothing
// else; Settings edits it. Shared so both read a model's strengths the same way.

export const MODEL_STRENGTHS = ["code", "reasoning", "fast", "general"] as const;
export type ModelStrength = (typeof MODEL_STRENGTHS)[number];

export const AUTO_STRATEGIES = ["smart", "priority", "round-robin"] as const;
export type AutoStrategy = (typeof AUTO_STRATEGIES)[number];

export const MAX_AUTO_POOL_MODELS = 64;

export interface AutoPoolModel {
  instanceId: string;
  model: string;
  label?: string;
  /** Absent: read from the model's name (modelStrengths). */
  strengths?: ModelStrength[];
}

export interface AutoPool {
  /** In priority order. The only models Auto may ever use. */
  enabledModels: AutoPoolModel[];
  strategy: AutoStrategy;
  /** A small model that sorts prompts for "smart". It never answers them. */
  routerModel?: { instanceId: string; model: string } | null;
}

/** The sorting model "Clef-Flash": ASTER's decision model on the person's
 * Cloudflare account, the same one rooms set to Clef ask. Not an engine. */
export const CLEF_ROUTER = { instanceId: "clef", model: "clef-flash" } as const;
export const isClefRouter = (router: { instanceId: string; model: string } | null | undefined): boolean =>
  router?.instanceId === CLEF_ROUTER.instanceId && router.model === CLEF_ROUTER.model;

export const EMPTY_AUTO_POOL: AutoPool = { enabledModels: [], strategy: "smart", routerModel: null };

/** How long each kind of work may wait for a model's first words. A model
 * measured slower than this is passed over while a quicker one can do it: a
 * local model reading a long prompt can need a minute before it says "hi". */
export const FIRST_OUTPUT_BUDGET_MS: Record<ModelStrength, number> = {
  fast: 8_000, general: 25_000, code: 60_000, reasoning: 60_000,
};

type ModelRef = { instanceId: string; model: string };

export const sameModel = (a: ModelRef, b: ModelRef): boolean => a.instanceId === b.instanceId && a.model === b.model;

/** Whether a model is checked in the pool. */
export const inAutoPool = (pool: AutoPool, selection: ModelRef): boolean =>
  pool.enabledModels.some((entry) => sameModel(entry, selection));

const SMALL_NAME = /(?:^|[^a-z])(?:haiku|flash|mini|nano|lite|small|fast|instant|spark)(?:[^a-z]|$)/i;
// Up to 4B parameters is quick on a laptop. An 8B or 9B local model (often
// one that thinks first) takes far longer, so its size says nothing about speed.
const SMALL_SIZE = /(?<![\w.])(?:0?\.\d+|[1-4](?:\.\d+)?)b(?![a-z])/i;
const SMALL = { test: (name: string) => SMALL_NAME.test(name) || SMALL_SIZE.test(name) };
const CODER = /code|coder|codex|devstral/i;
const ALL_ROUND = /sonnet/i;
const DEEP = /opus|fable|think|reason|[-_ ]pro(?:[^a-z]|$)|(?:^|[^a-z])(?:o[1-9]|r1|max|high)(?:[^a-z]|$)/i;

/** What a model is used for: the person's own choice, else a reading of its
 * name. A name that says nothing is a general model. */
export function modelStrengths(entry: Pick<AutoPoolModel, "model" | "label" | "strengths">): ModelStrength[] {
  if (entry.strengths?.length) return entry.strengths;
  const name = `${entry.model} ${entry.label ?? ""}`;
  const read: ModelStrength[] = [];
  if (CODER.test(name)) read.push("code");
  if (ALL_ROUND.test(name)) read.push("code", "general");
  if (SMALL.test(name)) read.push("fast");
  else if (DEEP.test(name)) read.push("reasoning", "code");
  return read.length ? [...new Set(read)] : ["general"];
}
