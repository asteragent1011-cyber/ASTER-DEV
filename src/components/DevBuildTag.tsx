import { t } from "@/lib/i18n";

/** ASTER Dev runs beside the installed app; this says which window is which.
 * Top centre, clear of the macOS traffic lights and Windows caption buttons,
 * and never in the way of a click. */
export function DevBuildTag() {
  if (window.ogb?.appChannel !== "dev") return null;
  return (
    <div data-dev-build-tag aria-hidden="true"
      className="pointer-events-none fixed left-1/2 top-1.5 z-[2147483000] -translate-x-1/2 select-none rounded-full bg-[#E8792F] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold tracking-wider text-white shadow-sm">
      {t("app.devBuild")}
    </div>
  );
}
