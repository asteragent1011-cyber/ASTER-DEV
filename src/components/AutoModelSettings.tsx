import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Search, X } from "lucide-react";
import { api, useStore, type ConfigStatus, type InstanceInfo } from "@/state/store";
import {
  AUTO_STRATEGIES, CLEF_ROUTER, EMPTY_AUTO_POOL, FIRST_OUTPUT_BUDGET_MS, MAX_AUTO_POOL_MODELS, isClefRouter, MODEL_STRENGTHS, inAutoPool, modelStrengths, sameModel,
  type AutoPool, type AutoPoolModel, type AutoStrategy, type ModelStrength,
} from "../../shared/auto-pool";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { poolModelLabel } from "./ModelAutoRow";
import { Card } from "./SettingsPrimitives";

const SEARCH_FROM = 12;
const selectClass = "w-full min-w-0 rounded-lg border border-hairline/40 bg-inset px-3 py-2 text-[13px] text-ink disabled:opacity-50";

/** Models that can run now; a local model needs no sign-in. */
const offeredModels = (instance: InstanceInfo) =>
  instance.models.options.filter((option) => instance.snapshot.authenticated !== false || option.custom);

/** Engines Auto can use right now: running, allowed, with a model to offer. */
export const readyEngines = (instances: readonly InstanceInfo[]) =>
  instances.filter((instance) => instance.snapshot.state === "available" && !instance.policy && offeredModels(instance).length > 0);

/** Engines left out of the list, so people know why they are missing. */
export const notConnectedEngines = (instances: readonly InstanceInfo[]) =>
  instances.filter((instance) => !instance.policy && !readyEngines([instance]).length);

/** How this engine is connected, from what the server knows. A sign-in says
 * nothing about the plan behind it, so it is never called more than that. */
export function engineStatus(instance: InstanceInfo): string {
  const account = instance.snapshot.account;
  if (instance.driverKind === "ollama") return t("autoModel.status.local");
  if (account?.method === "api-key" || instance.access === "api") return t("autoModel.status.apiKey");
  if (account?.email) return t("autoModel.status.signedInAs", { email: account.email });
  return t("autoModel.status.signedIn");
}

/** What Auto has learned about one model's speed, for its row: how long it
 * takes to start answering, and whether that keeps it from quick messages. */
export function speedNote(firstOutputMs: number | undefined, local: boolean): { text: string; slow: boolean } | null {
  if (firstOutputMs === undefined) return local ? { text: t("autoModel.speed.localUntimed"), slow: true } : null;
  const seconds = Math.max(1, Math.round(firstOutputMs / 1000));
  const slow = firstOutputMs > FIRST_OUTPUT_BUDGET_MS.fast;
  return { text: t(slow ? "autoModel.speed.slow" : "autoModel.speed.quick", { seconds }), slow };
}

type ModelSpeed = { instanceId: string; model: string; firstOutputMs: number };
type LastSort = { by: "router" | "rules"; kind: ModelStrength; at: number };

/** Move one entry a place up or down. */
export function moved(models: readonly AutoPoolModel[], index: number, by: -1 | 1): AutoPoolModel[] {
  const next = [...models];
  [next[index], next[index + by]] = [next[index + by]!, next[index]!];
  return next;
}

/** Turn one strength on or off. Starting from what the name says makes the
 * first click edit what is shown; none left hands it back to the name. */
/** Whether the sorting model answered for the last message, or the rules did. */
export function lastSortNote(last: LastSort): string {
  return t(`autoModel.router.last.${last.by}`, { kind: t(`autoModel.strength.${last.kind}`) });
}

export function withStrength(entry: AutoPoolModel, strength: ModelStrength): AutoPoolModel {
  const shown = modelStrengths(entry);
  const next = MODEL_STRENGTHS.filter((each) => (each === strength) !== shown.includes(each));
  const { strengths: _strengths, ...model } = entry;
  return next.length ? { ...model, strengths: next } : model;
}

/** Settings → Engines: which models Auto may use, and how it chooses. Every
 * change saves at once; the server's answer is what stays on screen. */
export function AutoModelSettings() {
  const { state, dispatch } = useStore();
  const [draft, setDraft] = useState<AutoPool | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const saving = useRef(false);
  const strategyId = useId();
  const routerId = useId();
  const pool = draft ?? state.config?.autoPool ?? EMPTY_AUTO_POOL;
  const busy = draft !== null || !state.config;
  const [speeds, setSpeeds] = useState<ModelSpeed[]>([]);
  const [lastSort, setLastSort] = useState<LastSort | null>(null);
  const poolKey = JSON.stringify(pool.enabledModels);
  useEffect(() => {
    let live = true;
    api<{ speeds: ModelSpeed[]; lastSort?: LastSort | null }>("/api/auto-model/speeds")
      .then((answer) => { if (live) { setSpeeds(answer.speeds); setLastSort(answer.lastSort ?? null); } })
      .catch(() => { /* speeds are a hint; the list works without them */ });
    return () => { live = false; };
  }, [poolKey]);

  const save = async (next: AutoPool) => {
    if (saving.current) return;
    saving.current = true;
    setDraft(next);
    setError("");
    try {
      dispatch({ type: "configStatus", config: await api<ConfigStatus>("/api/config", { method: "PUT", body: JSON.stringify({ autoPool: next }) }) });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("autoModel.error"));
    } finally {
      saving.current = false;
      setDraft(null);
    }
  };
  const setModels = (enabledModels: AutoPoolModel[]) => void save({ ...pool, enabledModels });
  const toggle = (instance: InstanceInfo, option: { id: string; label: string }) => {
    const entry = { instanceId: instance.instanceId, model: option.id };
    setModels(inAutoPool(pool, entry) ? pool.enabledModels.filter((each) => !sameModel(each, entry))
      : [...pool.enabledModels, { ...entry, label: option.label.slice(0, 200) }]);
  };

  const engines = readyEngines(state.instances);
  const missing = notConnectedEngines(state.instances);
  const search = query.trim().toLowerCase();
  const shown = engines
    .map((instance) => ({ instance, options: offeredModels(instance).filter((option) => !search || `${option.label} ${option.id}`.toLowerCase().includes(search)) }))
    .filter(({ options }) => options.length > 0);
  const full = pool.enabledModels.length >= MAX_AUTO_POOL_MODELS;
  const engineName = (instanceId: string) => state.instances.find((instance) => instance.instanceId === instanceId)?.displayName ?? instanceId;
  const routers = engines.filter((instance) => instance.capabilities?.promptRouter);
  // Clef-Flash runs on the person's Cloudflare account: no engine, no local memory.
  const clefReady = state.config?.decider?.clefConfigured === true;
  const routerOptions: Array<{ instanceId: string; model: string; name: string; disabled?: boolean }> = [
    // Listed even before it is set up, so people know it exists and where to set it up.
    { ...CLEF_ROUTER, name: t(clefReady ? "autoModel.router.clef" : "autoModel.router.clefSetUp"), disabled: !clefReady },
    ...routers.flatMap((instance) => offeredModels(instance).map((option) =>
      ({ instanceId: instance.instanceId, model: option.id, name: `${instance.displayName} · ${option.label}` }))),
  ];
  const router = pool.routerModel;
  const routerIndex = router ? routerOptions.findIndex((option) => sameModel(option, router)) : -1;

  return (
    <Card title={t("autoModel.title")} subtitle={t("autoModel.subtitle")}>
      <div data-auto-model-settings className="flex flex-col gap-5">
        {pool.enabledModels.length > 0 ? (
          <ol aria-label={t("autoModel.yours")} className="flex flex-col divide-y divide-hairline/40 rounded-lg border border-hairline/40">
            {pool.enabledModels.map((entry, index) => {
              const name = poolModelLabel(state.instances, entry);
              const ready = engines.some((instance) => instance.instanceId === entry.instanceId && offeredModels(instance).some((option) => option.id === entry.model));
              const strengths = modelStrengths(entry);
              const instance = state.instances.find((each) => each.instanceId === entry.instanceId);
              const local = instance?.driverKind === "ollama"
                || instance?.models.options.some((option) => option.id === entry.model && option.custom) === true;
              const speed = speedNote(speeds.find((each) => each.instanceId === entry.instanceId && each.model === entry.model)?.firstOutputMs, local);
              return (
                <li key={`${entry.instanceId}/${entry.model}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1 basis-40">
                    <div className="truncate text-[13px] font-medium text-ink" title={name}>{name}</div>
                    <div className="truncate text-[11.5px] text-ink-secondary">
                      {engineName(entry.instanceId)}{!ready && ` · ${t("autoModel.notReady")}`}
                    </div>
                    {speed && <div className={cn("text-[11.5px] leading-snug", speed.slow ? "text-warning" : "text-ink-secondary")}>{speed.text}</div>}
                  </div>
                  <div role="group" aria-label={t("autoModel.goodAt", { name })} className="flex flex-wrap gap-1">
                    {MODEL_STRENGTHS.map((strength) => (
                      <button key={strength} type="button" disabled={busy} aria-pressed={strengths.includes(strength)}
                        onClick={() => setModels(pool.enabledModels.map((each) => each === entry ? withStrength(entry, strength) : each))}
                        className={cn("rounded-full border px-2 py-0.5 text-[11.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70",
                          strengths.includes(strength) ? "border-accent/60 bg-control text-ink" : "border-hairline/40 text-ink-secondary hover:bg-control/60")}>
                        {t(`autoModel.strength.${strength}`)}
                      </button>
                    ))}
                  </div>
                  <div className="flex shrink-0">
                    {([[-1, ArrowUp, "autoModel.moveUp"], [1, ArrowDown, "autoModel.moveDown"]] as const).map(([by, Icon, label]) => (
                      <button key={by} type="button" aria-label={t(label, { name })} title={t(label, { name })}
                        disabled={busy || !pool.enabledModels[index + by]} onClick={() => setModels(moved(pool.enabledModels, index, by))}
                        className="flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-30">
                        <Icon size={13} aria-hidden="true" />
                      </button>
                    ))}
                    <button type="button" aria-label={t("autoModel.remove", { name })} title={t("autoModel.remove", { name })} disabled={busy}
                      onClick={() => setModels(pool.enabledModels.filter((each) => each !== entry))}
                      className="flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-control hover:text-ink">
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : <p className="text-[13px] text-ink-secondary">{t("autoModel.empty")}</p>}

        <div>
          <div className="mb-1 text-[13px] font-medium text-ink">{t("autoModel.choose")}</div>
          {engines.length > 0 && (
            <p className="mb-2 text-[12px] leading-relaxed text-ink-secondary">
              {t("autoModel.readyNow", { names: engines.map((instance) => instance.displayName).join(", ") })}
            </p>
          )}
          {engines.reduce((count, instance) => count + offeredModels(instance).length, 0) > SEARCH_FROM && (
            <div className="mb-2 flex items-center gap-2 rounded-lg border border-hairline/40 bg-inset px-2.5 py-1.5 focus-within:border-focus">
              <Search size={13} className="shrink-0 text-ink-secondary" aria-hidden="true" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("model.search")} aria-label={t("model.search")}
                className="w-full bg-transparent text-[12.5px] text-ink placeholder:text-ink-secondary focus:outline-none" />
            </div>
          )}
          <div className="flex flex-col divide-y divide-hairline/40 rounded-lg border border-hairline/40">
            {shown.map(({ instance, options }) => {
              const checked = pool.enabledModels.filter((entry) => entry.instanceId === instance.instanceId).length;
              return (
                // A search opens every engine it found something in.
                <details key={`${instance.instanceId}${search ? "-search" : ""}`} open={search ? true : undefined} className="group">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-[13px] text-ink [&::-webkit-details-marker]:hidden">
                    <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-ink-secondary transition-transform group-open:rotate-90 motion-reduce:transition-none" />
                    <span className="min-w-0 flex-1 truncate">
                      {instance.displayName}
                      <span className="ml-2 text-[11.5px] text-ink-secondary">
                        {engineStatus(instance)}
                      </span>
                    </span>
                    {checked > 0 && <span className="shrink-0 text-[11.5px] text-ink-secondary">{t("autoModel.checked", { count: checked })}</span>}
                  </summary>
                  <div className="max-h-64 overflow-y-auto px-3 pb-2">
                    {options.map((option) => {
                      const on = inAutoPool(pool, { instanceId: instance.instanceId, model: option.id });
                      return (
                        <label key={option.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-ink hover:bg-control/60">
                          <input type="checkbox" checked={on} disabled={busy || (!on && full)} onChange={() => toggle(instance, option)} className="accent-accent" />
                          <span className="min-w-0 truncate">{option.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </details>
              );
            })}
            {shown.length === 0 && (
              <p className="px-3 py-3 text-[12.5px] text-ink-secondary">{search ? t("model.noMatch", { query: query.trim() }) : t("autoModel.noEngines")}</p>
            )}
          </div>
          {missing.length > 0 && (
            <p className="mt-2 text-[12px] leading-relaxed text-ink-secondary">
              {t("autoModel.notConnected", { names: missing.map((instance) => instance.displayName).join(", ") })}
            </p>
          )}
          {full && <p className="mt-2 text-[12px] text-ink-secondary">{t("autoModel.full", { count: MAX_AUTO_POOL_MODELS })}</p>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor={strategyId} className="mb-2 block text-[13px] font-medium text-ink">{t("autoModel.strategy")}</label>
            <select id={strategyId} value={pool.strategy} disabled={busy} className={selectClass}
              onChange={(event) => void save({ ...pool, strategy: event.target.value as AutoStrategy })}>
              {AUTO_STRATEGIES.map((strategy) => <option key={strategy} value={strategy}>{t(`autoModel.strategy.${strategy}`)}</option>)}
            </select>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-secondary">{t(`autoModel.strategy.${pool.strategy}.hint`)}</p>
          </div>
          {pool.strategy === "smart" && (
            <div className="min-w-0">
              <label htmlFor={routerId} className="mb-2 block text-[13px] font-medium text-ink">{t("autoModel.router")}</label>
              <select id={routerId} value={router ? routerIndex : "none"} disabled={busy} className={selectClass}
                onChange={(event) => {
                  const choice = routerOptions[Number(event.target.value)];
                  void save({ ...pool, routerModel: choice ? { instanceId: choice.instanceId, model: choice.model } : null });
                }}>
                <option value="none">{t("autoModel.router.none")}</option>
                {router && routerIndex < 0 && <option value={-1} disabled>{`${isClefRouter(router) ? t("autoModel.router.clef") : `${engineName(router.instanceId)} · ${router.model}`} (${t("autoModel.notReady")})`}</option>}
                {routerOptions.map((option, index) => <option key={option.name} value={index} disabled={option.disabled}>{option.name}</option>)}
              </select>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-secondary">{t("autoModel.router.hint")}</p>
              {router && lastSort && <p className="mt-1 text-[12px] leading-relaxed text-ink-secondary">{lastSortNote(lastSort)}</p>}
            </div>
          )}
        </div>
        <p className="text-[12px] leading-relaxed text-ink-secondary">{t("autoModel.permissions")}</p>
        {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      </div>
    </Card>
  );
}
