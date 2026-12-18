import { Check, ChevronRight, Wand2 } from "lucide-react";
import { useStore, type InstanceInfo, type Message, type ModelSelection } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

/** A checked model by the names the person sees, e.g. "Claude Opus 5.5". */
export function poolModelLabel(instances: readonly InstanceInfo[], entry: { instanceId: string; model: string; label?: string }): string {
  return instances.find((instance) => instance.instanceId === entry.instanceId)?.models.options
    .find((option) => option.id === entry.model)?.label ?? entry.label ?? entry.model;
}

/** Which model Auto chose, beside a reply's time. */
export function AutoModelLabel({ engine }: { engine: NonNullable<Message["engine"]> }) {
  const { state } = useStore();
  const name = poolModelLabel(state.instances, { instanceId: engine.instanceId, model: engine.model ?? engine.driver });
  return (
    <span data-auto-model-label title={t("autoModel.picked", { name })}
      className="ml-2 min-w-0 self-end truncate pb-1 text-[11px] text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100">
      {t("autoModel.auto")} · {name}
    </span>
  );
}

/** "Auto" at the top of the model picker. With nothing checked yet it leads to
 * the place where models are checked instead of turning on a mode that cannot
 * run. */
export function ModelAutoRow({ selection, onPick, onSetUp }: {
  selection: ModelSelection;
  onPick: (selection: ModelSelection) => void;
  onSetUp: () => void;
}) {
  const { state } = useStore();
  const models = state.config?.autoPool?.enabledModels ?? [];
  const names = models.slice(0, 3).map((entry) => poolModelLabel(state.instances, entry)).join(", ");
  const hint = models.length === 0 ? t("autoModel.row.setUp")
    : models.length > 3 ? t("autoModel.row.more", { names, count: models.length - 3 }) : names;
  return (
    <button type="button" data-model-auto aria-pressed={selection.auto === true}
      onClick={() => models.length
        ? onPick({ instanceId: selection.instanceId, model: selection.model, auto: true })
        : onSetUp()}
      className={cn("flex w-full shrink-0 items-center gap-2.5 border-b border-hairline/40 px-4 py-2.5 text-left hover:bg-control/60",
        selection.auto && "bg-control")}>
      <Wand2 size={15} className="shrink-0 text-accent" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium text-ink">{t("autoModel.auto")}</span>
        <span className="block truncate text-[11.5px] text-ink-secondary" title={hint}>{hint}</span>
      </span>
      {selection.auto ? <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />
        : models.length === 0 && <ChevronRight size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
    </button>
  );
}
