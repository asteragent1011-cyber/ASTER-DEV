// React 19 renderer for one A2UI v1.0 surface (Basic Catalog). Draws only the
// catalog's components from validated JSON — no agent HTML or script ever
// reaches the DOM: text is text, media URLs are sanitized, icons come from
// ASTER's own icon set, and the only side effects are the two the protocol
// allows on a press: dispatching an `event` action, or openUrl to an
// http(s) address in the system browser. ASTER adds one: ide.open, which
// opens a workspace file in the IDE and is unavailable anywhere else.
import { createContext, useContext, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft, ArrowRight, Bell, BellOff, Calendar, CalendarDays, Camera, Check, CircleAlert, CircleHelp, CircleUser,
  CreditCard, Download, Ellipsis, EllipsisVertical, Eye, EyeOff, FastForward, Folder, Heart, HeartOff, House, Image,
  Info, Lock, LockOpen, Mail, MapPin, Menu, Paperclip, Pause, Pencil, Phone, Play, Plus, Printer, RefreshCw, Rewind,
  Search, Send, Settings, Share2, ShoppingCart, SkipBack, SkipForward, Square, Star, StarHalf, StarOff, Trash2,
  TriangleAlert, Upload, User, Volume1, Volume2, VolumeX, X, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { A2uiComponent, A2uiSurface } from "../../../shared/a2ui/surface";
import { setAtPointer } from "../../../shared/a2ui/surface";
import { sanitizeMediaUrl } from "../../../shared/a2ui/vendor/sanitize_media_url";
import { IDE_OPEN, ideOpenTarget, type IdeOpenTarget } from "../../../shared/a2ui/ide-open";
import {
  absolutePath, failingChecks, isBinding, parseDate, resolveBoolean, resolveContext, resolveNumber, resolveString,
  resolveStringList, resolveValue, safeOpenUrl, stringify, type EvalContext,
} from "./evaluate";

export interface A2uiEventAction {
  name: string;
  sourceComponentId: string;
  context: Record<string, unknown>;
  userMessage?: string;
  dataModel: Record<string, unknown>;
}

interface RenderEnv {
  byId: Map<string, A2uiComponent>;
  model: Record<string, unknown>;
  readOnly: boolean;
  /** Set after a submit attempt: show every failing check, not only touched ones. */
  showAllChecks: boolean;
  touched: Set<string>;
  setValue: (path: string, value: unknown) => void;
  touch: (componentKey: string) => void;
  onEvent: (action: A2uiEventAction) => void;
  onOpenUrl: (url: string) => void;
  /** Set only inside the ASTER IDE. */
  onOpenFile?: (target: IdeOpenTarget) => void;
}

const Env = createContext<RenderEnv | null>(null);
const MAX_DEPTH = 40;

const ICONS: Record<string, LucideIcon> = {
  accountCircle: CircleUser, add: Plus, arrowBack: ArrowLeft, arrowForward: ArrowRight, attachFile: Paperclip,
  calendarToday: Calendar, call: Phone, camera: Camera, check: Check, close: X, delete: Trash2, download: Download,
  edit: Pencil, event: CalendarDays, error: CircleAlert, fastForward: FastForward, favorite: Heart, favoriteOff: HeartOff,
  folder: Folder, help: CircleHelp, home: House, info: Info, locationOn: MapPin, lock: Lock, lockOpen: LockOpen,
  mail: Mail, menu: Menu, moreVert: EllipsisVertical, moreHoriz: Ellipsis, notificationsOff: BellOff,
  notifications: Bell, pause: Pause, payment: CreditCard, person: User, phone: Phone, photo: Image, play: Play,
  print: Printer, refresh: RefreshCw, rewind: Rewind, search: Search, send: Send, settings: Settings, share: Share2,
  shoppingCart: ShoppingCart, skipNext: SkipForward, skipPrevious: SkipBack, star: Star, starHalf: StarHalf,
  starOff: StarOff, stop: Square, upload: Upload, visibility: Eye, visibilityOff: EyeOff, volumeDown: Volume1,
  volumeMute: VolumeX, volumeOff: VolumeX, volumeUp: Volume2, warning: TriangleAlert,
};

const JUSTIFY: Record<string, string> = {
  start: "justify-start", center: "justify-center", end: "justify-end", spaceBetween: "justify-between",
  spaceAround: "justify-around", spaceEvenly: "justify-evenly", stretch: "justify-stretch",
};
const ALIGN: Record<string, string> = { start: "items-start", center: "items-center", end: "items-end", stretch: "items-stretch" };

export function A2uiSurfaceRenderer({ surface, readOnly, onEvent, onOpenUrl, onOpenFile }: {
  surface: A2uiSurface;
  readOnly: boolean;
  onEvent: (action: A2uiEventAction) => void;
  onOpenUrl: (url: string) => void;
  onOpenFile?: (target: IdeOpenTarget) => void;
}) {
  // The person's edits ride over the agent's data model, so an incremental
  // updateDataModel from the agent lands without discarding what they typed.
  const [edits, setEdits] = useState<Array<[string, unknown]>>([]);
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const [showAllChecks, setShowAllChecks] = useState(false);
  // A submitted card shows exactly what was submitted; a card waiting on its
  // submit keeps showing the person's edits.
  const submitted = surface.resolvedAction?.dataModel;
  const base = submitted ?? surface.dataModel;
  const model = useMemo(() => {
    let next = base;
    if (submitted) return next;
    for (const [path, value] of edits) {
      try {
        next = setAtPointer(next, path, value);
      } catch {
        // an edit whose path the agent has since removed is dropped
      }
    }
    return next;
  }, [base, edits, submitted]);
  const byId = useMemo(() => new Map(surface.components.map((component) => [component.id, component])), [surface.components]);
  const env: RenderEnv = {
    byId,
    model,
    readOnly,
    showAllChecks,
    touched,
    setValue: (path, value) => {
      if (readOnly) return;
      setEdits((current) => [...current.filter(([existing]) => existing !== path), [path, value]]);
    },
    touch: (key) => setTouched((current) => (current.has(key) ? current : new Set(current).add(key))),
    onEvent: (action) => {
      setShowAllChecks(true);
      onEvent(action);
    },
    onOpenUrl,
    ...(onOpenFile ? { onOpenFile } : {}),
  };
  return (
    <Env.Provider value={env}>
      <div className="a2ui-surface flex flex-col gap-3 text-ink" data-surface-id={surface.surfaceId}>
        <ComponentView id="root" scope="" depth={0} />
      </div>
    </Env.Provider>
  );
}

function useEnv(): RenderEnv {
  const env = useContext(Env);
  if (!env) throw new Error("A2UI component outside a surface");
  return env;
}

function ComponentView({ id, scope, index, depth, inFlex }: { id: string; scope: string; index?: number; depth: number; inFlex?: boolean }) {
  const env = useEnv();
  const component = env.byId.get(id);
  if (!component || depth > MAX_DEPTH) return null;
  const ctx: EvalContext = { model: env.model, scope, ...(index !== undefined ? { index } : {}) };
  const a11y = component["@accessibility"] as Record<string, unknown> | undefined;
  const hidden = a11y?.hidden !== undefined && resolveBoolean(a11y.hidden, ctx);
  const label = a11y?.label !== undefined ? resolveString(a11y.label, ctx) : undefined;
  const weight = typeof component.weight === "number" && inFlex ? component.weight : undefined;
  const style: CSSProperties | undefined = weight !== undefined ? { flexGrow: weight, flexBasis: 0, minWidth: 0 } : undefined;
  const node = renderComponent(component, ctx, depth, `${scope}#${component.id}`);
  if (!style && !hidden && !label) return node;
  return (
    <div style={style} aria-hidden={hidden || undefined} aria-label={label} aria-live={a11y?.live === "polite" || a11y?.live === "assertive" ? a11y.live : undefined}>
      {node}
    </div>
  );
}

function Children({ spec, ctx, depth, inFlex }: { spec: unknown; ctx: EvalContext; depth: number; inFlex?: boolean }) {
  if (Array.isArray(spec)) {
    return <>{spec.filter((id): id is string => typeof id === "string").map((id) => <ComponentView key={id} id={id} scope={ctx.scope} index={ctx.index} depth={depth + 1} inFlex={inFlex} />)}</>;
  }
  if (spec && typeof spec === "object" && typeof (spec as { componentId?: unknown }).componentId === "string") {
    const { componentId, path } = spec as { componentId: string; path: string };
    const listPath = absolutePath(String(path ?? ""), ctx);
    const items = resolveValue({ "@path": listPath }, { ...ctx, scope: "" });
    if (!Array.isArray(items)) return null;
    const base = listPath === "/" ? "" : listPath;
    return (
      <>
        {items.slice(0, 200).map((_item, i) => (
          <ComponentView key={`${componentId}-${i}`} id={componentId} scope={`${base}/${i}`} index={i} depth={depth + 1} inFlex={inFlex} />
        ))}
      </>
    );
  }
  return null;
}

function renderComponent(component: A2uiComponent, ctx: EvalContext, depth: number, key: string): ReactNode {
  switch (component.component) {
    case "Text": return <TextView component={component} ctx={ctx} />;
    case "Image": return <ImageView component={component} ctx={ctx} />;
    case "Icon": return <IconView component={component} ctx={ctx} />;
    case "Video": {
      const url = sanitizeMediaUrl(resolveString(component.url, ctx));
      const poster = component.posterUrl !== undefined ? sanitizeMediaUrl(resolveString(component.posterUrl, ctx)) : undefined;
      return url ? <video className="w-full rounded-lg" src={url} poster={poster} controls preload="metadata" /> : null;
    }
    case "AudioPlayer": {
      const url = sanitizeMediaUrl(resolveString(component.url, ctx));
      const description = component.description !== undefined ? resolveString(component.description, ctx) : "";
      return url ? (
        <div className="flex w-full flex-col gap-1">
          {description && <div className="text-[13px] text-ink-secondary">{description}</div>}
          <audio className="w-full" src={url} controls preload="metadata" />
        </div>
      ) : null;
    }
    case "Row":
      return (
        <div className={cn("flex w-full flex-row flex-wrap gap-3", JUSTIFY[String(component.justify)] ?? "justify-start", ALIGN[String(component.align)] ?? "items-stretch")}>
          <Children spec={component.children} ctx={ctx} depth={depth} inFlex />
        </div>
      );
    case "Column":
      return (
        <div className={cn("flex w-full flex-col gap-3", JUSTIFY[String(component.justify)] ?? "justify-start", ALIGN[String(component.align)] ?? "items-stretch")}>
          <Children spec={component.children} ctx={ctx} depth={depth} inFlex />
        </div>
      );
    case "List": {
      const horizontal = component.direction === "horizontal";
      return (
        <div className={cn(
          "flex gap-3",
          horizontal ? "w-full flex-row overflow-x-auto pb-1 [&>*]:max-w-[16rem] [&>*]:shrink-0" : "max-h-96 flex-col overflow-y-auto",
          ALIGN[String(component.align)] ?? "items-stretch",
        )}>
          <Children spec={component.children} ctx={ctx} depth={depth} />
        </div>
      );
    }
    case "Card":
      return (
        <div className="w-full rounded-xl border border-hairline/40 bg-raised p-4">
          {typeof component.child === "string" && <ComponentView id={component.child} scope={ctx.scope} index={ctx.index} depth={depth + 1} />}
        </div>
      );
    case "Tabs": return <TabsView component={component} ctx={ctx} depth={depth} />;
    case "Modal": return <ModalView component={component} ctx={ctx} depth={depth} />;
    case "Divider":
      return component.axis === "vertical"
        ? <div className="w-px self-stretch bg-hairline/60" role="separator" aria-orientation="vertical" />
        : <hr className="w-full border-0 border-t border-hairline/50" />;
    case "Button": return <ButtonView component={component} ctx={ctx} depth={depth} />;
    case "TextField": return <TextFieldView component={component} ctx={ctx} fieldKey={key} />;
    case "CheckBox": return <CheckBoxView component={component} ctx={ctx} fieldKey={key} />;
    case "ChoicePicker": return <ChoicePickerView component={component} ctx={ctx} fieldKey={key} />;
    case "Slider": return <SliderView component={component} ctx={ctx} fieldKey={key} />;
    case "DateTimeInput": return <DateTimeView component={component} ctx={ctx} fieldKey={key} />;
    default:
      return null;
  }
}

/** Simple Markdown only (bold, italic, inline code, line breaks), rendered
 * as React text nodes — never as HTML. Links and images stay plain text. */
function InlineMarkdown({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <>
      {lines.map((line, lineIndex) => {
        const cleaned = line.replace(/^#{1,6}\s+/, "").replace(/^\s*[-*]\s+/, "• ");
        const parts = cleaned.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g).filter(Boolean);
        return (
          <span key={lineIndex}>
            {lineIndex > 0 && <br />}
            {parts.map((part, i) => part.startsWith("**") && part.endsWith("**") && part.length > 4
              ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>
              : part.startsWith("`") && part.endsWith("`") && part.length > 2
                ? <code key={i} className="rounded bg-inset px-1 font-mono text-[0.92em]">{part.slice(1, -1)}</code>
                : (part.startsWith("*") && part.endsWith("*") || part.startsWith("_") && part.endsWith("_")) && part.length > 2
                  ? <em key={i}>{part.slice(1, -1)}</em>
                  : <span key={i}>{part}</span>)}
          </span>
        );
      })}
    </>
  );
}

function TextView({ component, ctx }: { component: A2uiComponent; ctx: EvalContext }) {
  const text = resolveString(component.text, ctx);
  if (!text) return null;
  return (
    <div className={cn("min-w-0 break-words", component.variant === "caption" ? "text-[13px] text-ink-secondary" : "text-[15px] leading-relaxed text-ink")}>
      <InlineMarkdown text={text} />
    </div>
  );
}

const IMAGE_VARIANT: Record<string, string> = {
  icon: "size-6 rounded",
  avatar: "size-10 rounded-full",
  smallFeature: "size-24 rounded-lg",
  mediumFeature: "w-full max-w-[300px] rounded-lg",
  largeFeature: "w-full max-h-[400px] rounded-lg",
  header: "h-[200px] w-full rounded-lg",
};
const IMAGE_FIT: Record<string, string> = { contain: "object-contain", cover: "object-cover", fill: "object-fill", none: "object-none", scaleDown: "object-scale-down" };

function ImageView({ component, ctx }: { component: A2uiComponent; ctx: EvalContext }) {
  const url = sanitizeMediaUrl(resolveString(component.url, ctx));
  if (!url) return null;
  const variant = String(component.variant ?? "mediumFeature");
  const fit = component.variant === "header" && component.fit === undefined ? "cover" : String(component.fit ?? "fill");
  return (
    <img
      src={url}
      alt={component.description !== undefined ? resolveString(component.description, ctx) : ""}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={cn("bg-inset", IMAGE_VARIANT[variant] ?? IMAGE_VARIANT.mediumFeature, IMAGE_FIT[fit] ?? "object-fill")}
    />
  );
}

const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]{1,4096}$/;

function IconView({ component, ctx }: { component: A2uiComponent; ctx: EvalContext }) {
  const name = component.name;
  if (name && typeof name === "object" && !isBinding(name) && "svgPath" in name) {
    const d = resolveString((name as { svgPath: unknown }).svgPath, ctx);
    if (!SVG_PATH.test(d)) return null;
    return <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="currentColor" aria-hidden="true"><path d={d} /></svg>;
  }
  const Icon = ICONS[stringify(resolveValue(name, ctx))];
  return Icon ? <Icon className="size-6 shrink-0" aria-hidden="true" /> : null;
}

function TabsView({ component, ctx, depth }: { component: A2uiComponent; ctx: EvalContext; depth: number }) {
  const [selected, setSelected] = useState(0);
  const tabs = Array.isArray(component.tabs) ? (component.tabs as Array<{ title: unknown; child: unknown }>) : [];
  const active = tabs[Math.min(selected, tabs.length - 1)];
  return (
    <div className="flex w-full flex-col gap-3">
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-hairline/50">
        {tabs.map((tab, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === selected}
            onClick={() => setSelected(i)}
            className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-1.5 text-[14px]", i === selected ? "border-accent font-semibold text-ink" : "border-transparent text-ink-secondary hover:text-ink")}
          >
            {resolveString(tab.title, ctx)}
          </button>
        ))}
      </div>
      {active && typeof active.child === "string" && <ComponentView id={active.child} scope={ctx.scope} index={ctx.index} depth={depth + 1} />}
    </div>
  );
}

function ModalView({ component, ctx, depth }: { component: A2uiComponent; ctx: EvalContext; depth: number }) {
  const [open, setOpen] = useState(false);
  const env = useEnv();
  return (
    <>
      <div
        className="contents"
        onClickCapture={(event) => {
          // The trigger only opens the dialog; it never dispatches its own action.
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {typeof component.trigger === "string" && <ComponentView id={component.trigger} scope={ctx.scope} index={ctx.index} depth={depth + 1} />}
      </div>
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => setOpen(false)} role="presentation">
          <div
            role="dialog"
            aria-modal="true"
            className="relative max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-hairline/50 bg-card p-5 text-ink shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" onClick={() => setOpen(false)} aria-label={t("a2ui.close")} className="absolute right-3 top-3 rounded-md p-1 text-ink-secondary hover:bg-control hover:text-ink">
              <X size={16} />
            </button>
            <Env.Provider value={env}>
              {typeof component.content === "string" && <ComponentView id={component.content} scope={ctx.scope} index={ctx.index} depth={depth + 1} />}
            </Env.Provider>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function ButtonView({ component, ctx, depth }: { component: A2uiComponent; ctx: EvalContext; depth: number }) {
  const env = useEnv();
  const blocked = failingChecks(component["@checks"], ctx).length > 0;
  const action = component.action as { event?: { name: string; context?: unknown; userMessage?: unknown }; functionCall?: { "@call"?: string; args?: Record<string, unknown> } } | undefined;
  const isEvent = Boolean(action?.event);
  const call = action?.functionCall;
  // ide.open: the resolved args must name a usable file, and only the IDE
  // can open it; elsewhere the button stays visible but says why it is off.
  const fileTarget = call?.["@call"] === IDE_OPEN
    ? ideOpenTarget(resolveValue(call.args?.path, ctx), resolveValue(call.args?.line, ctx))
    : undefined;
  const fileUnavailable = fileTarget !== undefined && (!fileTarget || !env.onOpenFile);
  const disabled = blocked || (env.readOnly && isEvent) || fileUnavailable;
  const hint = fileTarget === undefined ? undefined
    : !env.onOpenFile ? t("a2ui.ideOpenOnlyInIde")
    : fileTarget ? t("a2ui.ideOpenTitle", { path: fileTarget.line ? `${fileTarget.path}:${fileTarget.line}` : fileTarget.path })
    : t("a2ui.ideOpenInvalid");
  const variant = String(component.variant ?? "default");
  return (
    <button
      type="button"
      disabled={disabled}
      title={hint}
      onClick={() => {
        if (action?.event) {
          const userMessage = action.event.userMessage !== undefined ? resolveString(action.event.userMessage, ctx) : undefined;
          env.onEvent({
            name: action.event.name,
            sourceComponentId: component.id,
            context: resolveContext(action.event.context, ctx),
            ...(userMessage ? { userMessage } : {}),
            dataModel: env.model,
          });
        } else if (call?.["@call"] === "openUrl") {
          const url = safeOpenUrl(resolveValue(call.args?.url, ctx));
          if (url) env.onOpenUrl(url);
        } else if (fileTarget) {
          env.onOpenFile?.(fileTarget);
        }
      }}
      className={cn(
        "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg px-3.5 py-1.5 text-[14px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-accent text-accent-ink hover:opacity-90",
        variant === "borderless" && "px-1 text-accent-text hover:underline",
        variant === "default" && "border border-hairline/60 bg-control text-ink hover:bg-raised-hover",
      )}
    >
      {typeof component.child === "string" && <ComponentView id={component.child} scope={ctx.scope} index={ctx.index} depth={depth + 1} />}
    </button>
  );
}

function FieldShell({ label, errors, children, htmlFor }: { label?: string; errors: string[]; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      {label && <label htmlFor={htmlFor} className="text-[13px] font-medium text-ink-secondary">{label}</label>}
      {children}
      {errors.map((error, i) => <div key={i} className="text-[12px] text-danger">{error}</div>)}
    </div>
  );
}

/** Field state: the bound path (two-way) or local state for a literal value. */
function useField(component: A2uiComponent, ctx: EvalContext, fieldKey: string) {
  const env = useEnv();
  const bound = isBinding(component.value) ? absolutePath(component.value["@path"], ctx) : null;
  const [local, setLocal] = useState<unknown>(() => (bound ? undefined : resolveValue(component.value, ctx)));
  const value = bound ? resolveValue(component.value, ctx) : local;
  const set = (next: unknown) => {
    env.touch(fieldKey);
    if (bound) env.setValue(bound, next);
    else setLocal(next);
  };
  const showErrors = env.showAllChecks || env.touched.has(fieldKey);
  const errors = showErrors && !env.readOnly ? failingChecks(component["@checks"], ctx) : [];
  return { value, set, errors, readOnly: env.readOnly, id: `a2ui-${fieldKey.replace(/[^\w-]/g, "_")}` };
}

const inputClass = "w-full rounded-lg border border-hairline/50 bg-inset px-3 py-2 text-[15px] text-ink placeholder:text-ink-secondary focus:outline-none focus:ring-2 focus:ring-focus disabled:opacity-70";

function TextFieldView({ component, ctx, fieldKey }: { component: A2uiComponent; ctx: EvalContext; fieldKey: string }) {
  const field = useField(component, ctx, fieldKey);
  const variant = String(component.variant ?? "shortText");
  const label = resolveString(component.label, ctx);
  const placeholder = component.placeholder !== undefined ? resolveString(component.placeholder, ctx) : undefined;
  const text = stringify(field.value);
  return (
    <FieldShell label={label} errors={field.errors} htmlFor={field.id}>
      {variant === "longText" ? (
        <textarea id={field.id} rows={3} className={cn(inputClass, "resize-y")} value={text} placeholder={placeholder} disabled={field.readOnly} onChange={(event) => field.set(event.target.value)} />
      ) : (
        <input
          id={field.id}
          className={inputClass}
          type={variant === "obscured" ? "password" : variant === "number" ? "number" : "text"}
          inputMode={variant === "number" ? "decimal" : undefined}
          value={text}
          placeholder={placeholder}
          disabled={field.readOnly}
          onChange={(event) => {
            const raw = event.target.value;
            const number = variant === "number" && raw.trim() !== "" ? Number(raw) : NaN;
            field.set(Number.isFinite(number) ? number : raw);
          }}
        />
      )}
    </FieldShell>
  );
}

function CheckBoxView({ component, ctx, fieldKey }: { component: A2uiComponent; ctx: EvalContext; fieldKey: string }) {
  const field = useField(component, ctx, fieldKey);
  const label = resolveString(component.label, ctx);
  return (
    <FieldShell errors={field.errors}>
      <label className="inline-flex cursor-pointer items-center gap-2 text-[15px] text-ink has-[:disabled]:cursor-default">
        <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={field.value === true} disabled={field.readOnly} onChange={(event) => field.set(event.target.checked)} />
        {label && <span>{label}</span>}
      </label>
    </FieldShell>
  );
}

function ChoicePickerView({ component, ctx, fieldKey }: { component: A2uiComponent; ctx: EvalContext; fieldKey: string }) {
  const field = useField(component, ctx, fieldKey);
  const [filter, setFilter] = useState("");
  const multiple = component.variant === "multipleSelection";
  const chips = component.displayStyle === "chips";
  const selected = Array.isArray(field.value) ? field.value.filter((item): item is string => typeof item === "string") : resolveStringList(field.value, ctx);
  const options = (Array.isArray(component.options) ? component.options : []) as Array<{ label: unknown; value: string }>;
  const visible = options
    .map((option) => ({ value: option.value, label: resolveString(option.label, ctx) }))
    .filter((option) => !filter || option.label.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (value: string) => {
    if (!multiple) return field.set([value]);
    field.set(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  };
  const label = component.label !== undefined ? resolveString(component.label, ctx) : "";
  return (
    <FieldShell label={label} errors={field.errors}>
      {component.filterable === true && !field.readOnly && (
        <input className={inputClass} value={filter} placeholder={t("a2ui.filter")} onChange={(event) => setFilter(event.target.value)} />
      )}
      <div role={multiple ? "group" : "radiogroup"} aria-label={label || undefined} className={cn(chips ? "flex flex-wrap gap-2" : "flex flex-col gap-1.5")}>
        {visible.map((option) => {
          const on = selected.includes(option.value);
          return chips ? (
            <button
              key={option.value}
              type="button"
              role={multiple ? "checkbox" : "radio"}
              aria-checked={on}
              disabled={field.readOnly}
              onClick={() => toggle(option.value)}
              className={cn(
                "rounded-full border px-3 py-1 text-[14px] transition-colors disabled:cursor-default",
                on ? "border-accent bg-accent text-accent-ink" : "border-hairline/60 bg-control text-ink hover:bg-raised-hover",
              )}
            >
              {option.label}
            </button>
          ) : (
            <label key={option.value} className="inline-flex cursor-pointer items-center gap-2 text-[15px] text-ink has-[:disabled]:cursor-default">
              <input
                type={multiple ? "checkbox" : "radio"}
                className="size-4 accent-[var(--color-accent)]"
                checked={on}
                disabled={field.readOnly}
                onChange={() => toggle(option.value)}
              />
              <span>{option.label}</span>
            </label>
          );
        })}
      </div>
    </FieldShell>
  );
}

function SliderView({ component, ctx, fieldKey }: { component: A2uiComponent; ctx: EvalContext; fieldKey: string }) {
  const field = useField(component, ctx, fieldKey);
  const min = typeof component.min === "number" ? component.min : 0;
  const max = typeof component.max === "number" ? component.max : 100;
  const steps = typeof component.steps === "number" && component.steps >= 1 ? component.steps : undefined;
  const step = steps ? (max - min) / steps : "any";
  const value = typeof field.value === "number" ? field.value : resolveNumber(field.value, ctx) ?? min;
  const label = component.label !== undefined ? resolveString(component.label, ctx) : "";
  return (
    <FieldShell label={label} errors={field.errors} htmlFor={field.id}>
      <div className="flex items-center gap-3">
        <input id={field.id} type="range" className="w-full accent-[var(--color-accent)]" min={min} max={max} step={step} value={value} disabled={field.readOnly} onChange={(event) => field.set(Number(event.target.value))} />
        <span className="min-w-[3ch] text-right text-[14px] tabular-nums text-ink-secondary">{Number.isInteger(value) ? value : value.toFixed(2)}</span>
      </div>
    </FieldShell>
  );
}

const pad = (value: number) => String(value).padStart(2, "0");

/** ISO 8601 in the model ↔ the native input's local format. */
function toInputValue(value: unknown, date: boolean, time: boolean): string {
  if (typeof value !== "string" || !value) return "";
  if (!date && time) return /^\d{2}:\d{2}/.test(value) ? value.slice(0, 5) : "";
  const parsed = parseDate(value);
  if (!parsed) return "";
  const day = `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
  return date && time ? `${day}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}` : day;
}

function fromInputValue(value: string, date: boolean, time: boolean): string {
  if (!value) return "";
  if (date && time) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  }
  if (!date && time) return `${value}:00`;
  return value;
}

function DateTimeView({ component, ctx, fieldKey }: { component: A2uiComponent; ctx: EvalContext; fieldKey: string }) {
  const field = useField(component, ctx, fieldKey);
  let date = component.enableDate === true;
  const time = component.enableTime === true;
  if (!date && !time) date = true;
  const type = date && time ? "datetime-local" : time ? "time" : "date";
  const bound = (key: "min" | "max") => component[key] !== undefined ? toInputValue(resolveString(component[key], ctx), date, time) || undefined : undefined;
  const label = component.label !== undefined ? resolveString(component.label, ctx) : "";
  return (
    <FieldShell label={label} errors={field.errors} htmlFor={field.id}>
      <input
        id={field.id}
        type={type}
        className={inputClass}
        value={toInputValue(field.value, date, time)}
        min={bound("min")}
        max={bound("max")}
        disabled={field.readOnly}
        onChange={(event) => field.set(fromInputValue(event.target.value, date, time))}
      />
    </FieldShell>
  );
}
