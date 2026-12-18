// The live preview beside the editor: a dev server from the terminal, shown
// in a native view the desktop places over this pane (electron/ide-preview.cjs).
// The view paints above the page, so it hides while a dialog, popover or
// folded panel crosses it, and while there is only an error to show.
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ExternalLink, Globe, Loader2, RotateCw, X } from "lucide-react";

import { t } from "@/lib/i18n";
import { EDITOR_MIN_WIDTH } from "@/lib/ide/workbench";
import { previewLabel } from "@/lib/ide/preview";
import { useNativeViewObscured } from "@/hooks/use-native-view-obscured";

const WIDTH = "aster.ide.preview.width";

function paneBounds(host: HTMLElement | null): DesktopWorkspaceBounds | null {
  const rect = host?.getBoundingClientRect();
  if (!rect || rect.width < 1 || rect.height < 1) return null;
  return { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
}

function readWidth(): number {
  const stored = Number(localStorage.getItem(WIDTH));
  return Number.isFinite(stored) && stored >= 240 ? stored : 480;
}

export function PreviewPane({ url, onClose, onScreenshot, onError }: {
  url: string;
  onClose: () => void;
  /** Hands a PNG of the page to the assistant's composer. */
  onScreenshot: (file: File) => void;
  onError: (message: string) => void;
}) {
  const bridge = window.ogb?.ide;
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<IdePreviewState>({ open: false });
  const [width, setWidth] = useState(readWidth);
  const [capturing, setCapturing] = useState(false);
  const obscured = useNativeViewObscured(host);
  const visible = state.open && state.status !== "error" && !obscured;

  useEffect(() => bridge?.onPreviewState?.(setState), [bridge]);
  useEffect(() => { localStorage.setItem(WIDTH, String(width)); }, [width]);

  // one native view per window: a new address reuses it, unmount closes it
  useEffect(() => {
    if (!bridge?.previewOpen) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      const bounds = paneBounds(host.current);
      if (cancelled || !bounds) return;
      bridge.previewOpen?.(url, bounds).then((opened) => { if (!cancelled) setState(opened); }, (error: unknown) => onError(error instanceof Error ? error.message : String(error)));
    });
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [bridge, url, onError]);
  useEffect(() => () => { void window.ogb?.ide?.previewClose?.(); }, []);

  // follow the pane: its own size, the row it sits in (side panels and the
  // terminal move it without resizing it) and the window
  const layout = useCallback(() => {
    const bounds = paneBounds(host.current);
    if (bounds && state.open) void bridge?.previewLayout?.(bounds, visible).catch(() => {});
  }, [bridge, state.open, visible]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(layout);
    observer.observe(element);
    if (element.parentElement?.parentElement) observer.observe(element.parentElement.parentElement);
    window.addEventListener("resize", layout);
    const frame = requestAnimationFrame(layout);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", layout);
    };
  }, [layout]);

  // after a failed load there is nothing to reload: ask for the address again
  const reload = () => {
    const bounds = paneBounds(host.current);
    if (state.status !== "error") void bridge?.previewReload?.();
    else if (bounds) void bridge?.previewOpen?.(state.url ?? url, bounds).then(setState, () => {});
  };

  const drag = (event: React.PointerEvent) => {
    event.preventDefault();
    const start = { x: event.clientX, width };
    const move = (e: PointerEvent) => setWidth(Math.min(1400, Math.max(240, start.width - (e.clientX - start.x))));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const screenshot = async () => {
    if (!bridge?.previewCapture) return;
    setCapturing(true);
    try {
      const bytes = await bridge.previewCapture();
      const name = `preview-${previewLabel(state.url ?? url).replace(/[^\w.-]+/g, "-")}.png`;
      onScreenshot(new File([new Uint8Array(bytes)], name, { type: "image/png" }));
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    } finally {
      setCapturing(false);
    }
  };

  const label = previewLabel(state.url ?? url);
  const button = "rounded p-1 text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-40";
  return (
    <>
      <div role="separator" aria-orientation="vertical" onPointerDown={drag} className="w-1 shrink-0 cursor-col-resize bg-hairline/30 hover:bg-accent/50" />
      <section
        aria-label={t("ide.preview.aria")}
        className="flex min-h-0 min-w-[240px] shrink-0 flex-col bg-app"
        style={{ width, maxWidth: `calc(100% - ${EDITOR_MIN_WIDTH}px)` }}
      >
        <div className="flex h-8 shrink-0 items-center gap-1 border-b border-hairline/60 px-2 text-[12px]">
          {state.status === "loading" ? <Loader2 size={13} className="shrink-0 animate-spin text-ink-tertiary" /> : <Globe size={13} className="shrink-0 text-ink-tertiary" />}
          <span className="min-w-0 flex-1 truncate text-ink-secondary" title={state.title || label}>{label}</span>
          <button type="button" aria-label={t("ide.preview.reload")} title={t("ide.preview.reload")} disabled={!state.open} onClick={reload} className={button}><RotateCw size={13} /></button>
          {bridge?.previewCapture && (
            <button type="button" aria-label={t("ide.preview.screenshot")} title={t("ide.preview.screenshotTitle")} disabled={!state.open || state.status === "error" || capturing} onClick={() => void screenshot()} className={button}>
              {capturing ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
            </button>
          )}
          <button type="button" aria-label={t("ide.preview.browser")} title={t("ide.preview.browser")} disabled={!state.open} onClick={() => void bridge?.previewOpenExternal?.()} className={button}><ExternalLink size={13} /></button>
          <button type="button" aria-label={t("ide.preview.close")} title={t("ide.preview.close")} onClick={onClose} className={button}><X size={13} /></button>
        </div>
        <div ref={host} data-native-view-host className="relative min-h-0 flex-1 bg-card">
          {state.status === "error" && (
            <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-[12.5px] text-ink-secondary">
              <p>{t("ide.preview.failed", { address: label })}</p>
              {state.error && <p className="font-mono text-[11.5px] text-ink-tertiary">{state.error}</p>}
              <button type="button" onClick={reload} className="rounded px-2 py-1 text-accent hover:bg-raised">{t("ide.preview.retry")}</button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
