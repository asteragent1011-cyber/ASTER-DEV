// Auto-update popup — a small card floating bottom-left, driven by the
// preload's updater bridge. Renders nothing in the browser/dev (no bridge)
// and while a background check runs; appears when actionable (an update to
// download, a download or build in progress, a restart to apply, a dmg to
// open, an error) and for a few seconds around a check the user asked for
// ("Checking GitHub…", then "up to date").
import { useEffect, useState } from "react";
import { ArrowDownToLine, Check, Hammer, HardDriveDownload, Loader2, PackageOpen, RefreshCw, Sparkles, X } from "lucide-react";
import { useUpdaterState, type UpdaterState } from "@/lib/updater";
import { useStore } from "@/state/store";
import { cn } from "@/lib/cn";
import { brand } from "../lib/brand";

// The one action button in the card. Disabled drops the accent fill for the
// flat raised grey — the "I heard you" the click needs while the main process
// gets going.
const primaryAction =
  "flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent py-1.5 text-[13px] font-medium text-white transition-colors disabled:cursor-default disabled:bg-control disabled:text-ink-secondary";

// electron-updater surfaces failures as a whole HTTP dump — status line,
// every response header, stack trace. That is unreadable in a 300px popup,
// so name the two cases that actually happen and clip anything else to its
// first line.
function friendlyError(message?: string): string {
  if (!message) return "Something went wrong.";
  if (/cannot find .*\.yml|404/i.test(message))
    return "No update has been published for this platform yet.";
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::/i.test(message))
    return "Couldn't reach the update server.";
  return message.split("\n")[0].slice(0, 140);
}

/** How long a manual check's "Checking…" / "up to date" stays on screen. */
const ACK_MS = 4000;

/** What a manual check looks like while nothing else is going on: the
 * running check, then the acknowledgement, then nothing. */
export function checkAcknowledgement(s: UpdaterState | null, now: number): "checking" | "up-to-date" | null {
  if (!s) return null;
  if (s.status === "checking" && s.manualCheckAt && now - s.manualCheckAt < 60_000) return "checking";
  if (s.status === "idle" && s.checkedAt && now - s.checkedAt < ACK_MS) return "up-to-date";
  return null;
}

/** A restart stops the profile server; never do it under a running reply. */
export function restartWaitsFor(bots: Array<{ busy?: boolean }>): number {
  return bots.filter((bot) => bot.busy).length;
}

export function UpdateBanner() {
  const s = useUpdaterState();
  const { state: store } = useStore();
  const [now, setNow] = useState(() => Date.now());
  const ack = checkAcknowledgement(s, now);
  // re-render once the acknowledgement expires so it goes away by itself
  useEffect(() => {
    if (ack !== "up-to-date" || !s?.checkedAt) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, s.checkedAt + ACK_MS - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [ack, s?.checkedAt]);
  useEffect(() => setNow(Date.now()), [s?.status, s?.checkedAt, s?.manualCheckAt]);
  // dismissal is per status+version, so the popup returns for the next
  // update (and when an available one finishes downloading)
  const [dismissed, setDismissed] = useState<string | null>(null);
  // A click has to go renderer → main → broadcast before the real status
  // arrives. Latch the pressed button as busy on the same frame so it greys
  // out immediately; the incoming status clears the latch.
  const [pending, setPending] = useState<"download" | "install" | "check" | null>(null);
  const status = s?.status;
  useEffect(() => setPending(null), [status]);

  if (!s) return null;
  if (ack) {
    return (
      <div role="status" className="animate-panel-in fixed bottom-4 left-4 z-50 flex w-[300px] items-center gap-2.5 rounded-xl border border-hairline/40 bg-panel p-3.5 shadow-2xl shadow-black/50">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
          {ack === "checking" ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
        </span>
        <div className="text-[13.5px] font-semibold text-ink">
          {ack === "checking" ? "Checking GitHub…" : `${brand().name} is up to date`}
        </div>
      </div>
    );
  }
  if (s.status === "idle" || s.status === "checking") return null;
  const key = `${s.status}:${s.version ?? ""}`;
  if (dismissed === key) return null;
  const updater = window.ogb!.updater!;

  // while busy the card owns the moment: no dismissing, no second click
  const installing = s.status === "installing";
  const preparing = s.status === "preparing";
  const building = s.status === "building";
  const busy = s.status === "downloading" || preparing || installing || building;
  // a dmg is opened by the user, a source build swaps the app and restarts
  const dmg = s.installMode === "dmg";
  const source = s.installMode === "source";
  const waitingOn = s.status === "downloaded" && !dmg ? restartWaitsFor(store.bots) : 0;
  // Ubuntu system packages can't be swapped under a running app, so the
  // command is copied and a terminal opens; the user finishes there.
  // Nothing restarts, and the card has to stop promising that it will.
  const handoff = s.installMode === "handoff";

  const title =
    s.status === "available" && source
      ? "New changes on GitHub"
      : s.status === "available"
      ? `${brand().name} ${s.version} is available`
      : building
        ? s.message || "Updating…"
      : s.status === "downloaded" && dmg
        ? `${s.version ?? "Update"} downloaded`
      : s.status === "downloaded" && source
        ? "Update ready"
      : s.status === "downloading"
        ? `Downloading ${s.version ?? "update"}…`
        : preparing
          ? "Preparing update…"
          : s.status === "downloaded"
            ? `${s.version} is ready`
            : installing
              ? handoff
                ? "Opening a terminal…"
                : "Restarting to update…"
              : s.status === "handed-off"
                ? "Finish in a terminal"
                : "Update failed";
  const subtitle =
    s.status === "available" && source
      ? `${s.message ? `“${s.message}” · ` : ""}build ${s.version} from your clone and install it.`
      : s.status === "available"
      ? dmg
        ? "Download the new .dmg from GitHub."
        : "A newer version is ready to download."
      : building
        ? "This takes a few minutes. You can keep using ASTER."
      : s.status === "downloaded" && dmg
        ? "Drag ASTER to Applications in the window that opened."
      : s.status === "downloaded" && waitingOn > 0
        ? `Restart waits for ${waitingOn === 1 ? "a reply" : `${waitingOn} replies`} to finish.`
      : s.status === "downloading"
        ? // no percent yet means the transfer hasn't reported in — don't imply 0
          s.percent == null
          ? "Starting download…"
          : `${Math.round(s.percent)}%`
        : preparing
          ? "Download complete. macOS is preparing the update."
          : s.status === "downloaded"
            ? handoff
              ? "Copy the install command and open a terminal."
              : "Restart to finish updating."
            : installing
              ? handoff
                ? "Copying the command…"
                : s.message || `${brand().name} will reopen in a moment.`
              : s.status === "handed-off"
                ? s.terminalOpened
                  ? "Command copied — paste it in the terminal that opened."
                  : "Command copied — paste it in a terminal to finish."
                : s.retryable === false
                  ? `${friendlyError(s.message?.split(" Quit and reopen ")[0])} Quit and reopen ${brand().name} before trying the update again.`
                  : friendlyError(s.message);

  return (
    <div className="animate-panel-in fixed bottom-4 left-4 z-50 w-[300px] rounded-xl border border-hairline/40 bg-panel p-3.5 shadow-2xl shadow-black/50">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
          <Sparkles size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-ink">{title}</div>
          <div className="mt-0.5 break-words text-[12.5px] text-ink-secondary" title={subtitle}>
            {subtitle}
          </div>
        </div>
        {!busy && (
          <button
            onClick={() => setDismissed(key)}
            className="shrink-0 rounded-md p-1 text-ink-secondary hover:bg-control hover:text-ink"
            title="Dismiss"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {s.status === "handed-off" && s.command && (
        <code className="mt-2.5 block overflow-x-auto rounded-lg bg-control px-2 py-1.5 font-mono text-[11.5px] whitespace-pre text-ink-secondary">
          {s.command}
        </code>
      )}

      {building && (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-control">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-accent" />
        </div>
      )}

      {s.status === "downloading" && (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-control">
          <div
            className={cn(
              "h-full rounded-full bg-accent transition-[width]",
              // before the first progress report, a sliver that breathes beats
              // a zero-width bar that looks stalled
              s.percent == null && "w-1/4 animate-pulse",
            )}
            style={s.percent == null ? undefined : { width: `${Math.min(100, Math.max(0, s.percent))}%` }}
          />
        </div>
      )}

      {(preparing || installing) && (
        <div className="mt-2.5 flex gap-2">
          <button
            disabled
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-control py-1.5 text-[13px] font-medium text-ink-secondary"
          >
            <Loader2 size={13} className="animate-spin" /> {preparing ? "Preparing…" : handoff ? "Opening…" : "Restarting…"}
          </button>
        </div>
      )}

      {!busy && (
        <div className="mt-2.5 flex gap-2">
          {s.status === "available" && (
            <button
              onClick={() => {
                setPending("download");
                void updater.download();
              }}
              disabled={pending !== null}
              className={primaryAction}
            >
              {pending === "download" ? (
                <>
                  <Loader2 size={13} className="animate-spin" /> Starting…
                </>
              ) : (
                source ? (
                  <>
                    <Hammer size={13} /> Build update
                  </>
                ) : (
                  <>
                    <ArrowDownToLine size={13} /> {dmg ? "Download .dmg" : "Download"}
                  </>
                )
              )}
            </button>
          )}
          {s.status === "downloaded" && (
            <button
              onClick={() => {
                if (!dmg) setPending("install");
                void updater.install();
              }}
              disabled={pending !== null || waitingOn > 0}
              className={primaryAction}
            >
              {pending === "install" ? (
                <>
                  <Loader2 size={13} className="animate-spin" /> {handoff ? "Opening…" : "Restarting…"}
                </>
              ) : dmg ? (
                <>
                  <HardDriveDownload size={13} /> Open .dmg
                </>
              ) : handoff ? (
                <>
                  <PackageOpen size={13} /> Install
                </>
              ) : (
                <>
                  <RefreshCw size={13} /> Restart to update
                </>
              )}
            </button>
          )}
          {s.status === "error" && s.retryable !== false && (
            <button
              onClick={() => {
                setPending("check");
                void updater.check();
              }}
              disabled={pending !== null}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-control py-1.5 text-[13px] text-ink hover:bg-raised-hover disabled:text-ink-secondary disabled:hover:bg-control"
            >
              {pending === "check" ? (
                <>
                  <Loader2 size={13} className="animate-spin" /> Checking…
                </>
              ) : (
                "Try again"
              )}
            </button>
          )}
          <button
            onClick={() => setDismissed(key)}
            disabled={pending !== null}
            className="rounded-lg px-3 py-1.5 text-[13px] text-ink-secondary hover:bg-control hover:text-ink disabled:opacity-50 disabled:hover:bg-transparent"
          >
            {/* after a hand-off there is nothing left to postpone */}
            {s.status === "handed-off" || s.retryable === false ? "Dismiss" : "Later"}
          </button>
        </div>
      )}
    </div>
  );
}
