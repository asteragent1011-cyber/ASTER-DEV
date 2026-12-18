// The tools the IDE's assistant can reach: the app's MCP servers and the
// connected apps (Composio), each with this blob's switch. The switches are
// the same per-bot settings as the blob's Access page and go through the
// same store action; adding, editing and signing in stay in Plugins.
import { memo, useCallback, useEffect, useState } from "react";
import { Globe, Plug, RefreshCw, Terminal } from "lucide-react";

import { api, useStore, type Bot } from "@/state/store";
import type { BotUpdatePatch } from "@/state/bot-patch-queue";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { connectorRows, mcpRows, nextConnectorGrants, nextMcpSelection, type McpListingInput, type McpRowStatus } from "@/lib/ide/tools";
import { BotAvatar } from "@/components/Avatar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { preloadConnectedApps } from "@/components/PluginsPanel";
import { Switch } from "@/components/SettingsPrimitives";
import { errorText } from "./useDocuments";

const ROW = "flex items-center gap-2 px-3 py-1.5 text-[12.5px]";
const NOTE = "px-3 text-[11.5px] leading-snug text-ink-tertiary";

const STATUS_LABEL: Record<McpRowStatus, LocaleKey> = {
  on: "ide.tools.status.on",
  off: "ide.tools.status.off",
  "needs-sign-in": "ide.tools.status.signIn",
  blocked: "ide.tools.status.blocked",
};

type Load<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; value: T };

export interface ToolsPanelProps {
  /** the bound bot, or the bound room's members */
  bots: readonly Bot[];
}

export const ToolsPanel = memo(function ToolsPanel({ bots }: ToolsPanelProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const bot = bots.find((candidate) => candidate.id === picked) ?? bots[0];

  return (
    <div className="h-full min-h-0 overflow-auto pb-4">
      {bots.length > 1 && (
        <div role="group" aria-label={t("ide.tools.whose")} className="flex flex-wrap gap-1 px-3 pt-2">
          {bots.map((member) => (
            <button
              key={member.id}
              type="button"
              aria-pressed={member.id === bot?.id}
              onClick={() => setPicked(member.id)}
              className={cn("flex max-w-full items-center gap-1.5 rounded-full py-0.5 pl-1 pr-2 text-[12px]", member.id === bot?.id ? "bg-raised text-ink" : "text-ink-secondary hover:bg-raised/60")}
            >
              <BotAvatar bot={member} size={16} /> <span className="truncate">{member.name}</span>
            </button>
          ))}
        </div>
      )}
      {bot
        ? <BotTools key={bot.id} bot={bot} />
        : <p className={cn(NOTE, "pt-3")}>{t("ide.tools.noBlob")}</p>}
    </div>
  );
});

function Heading({ children, action }: { children: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center px-3 py-2">
      <span className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">{children}</span>
      {action}
    </div>
  );
}

function BotTools({ bot }: { bot: Bot }) {
  const { dispatch } = useStore();
  const patch = (value: BotUpdatePatch) => dispatch({ type: "updateBot", botId: bot.id, patch: value });
  return (
    <>
      <McpSection bot={bot} onSelect={(mcpServers) => patch({ mcpServers })} />
      <div className="mt-3" />
      <AppsSection bot={bot} onGrants={(connectorTools) => patch({ connectorTools })} />
    </>
  );
}

function McpSection({ bot, onSelect }: { bot: Bot; onSelect: (next: string[] | null) => void }) {
  const [list, setList] = useState<Load<McpListingInput[]>>({ state: "loading" });
  const [counts, setCounts] = useState<Record<string, { tools: number } | { error: string } | "checking">>({});

  const load = useCallback(() => {
    api<{ servers?: McpListingInput[] }>("/api/mcp/servers")
      .then((response) => setList({ state: "ready", value: response.servers ?? [] }))
      .catch((error: unknown) => setList({ state: "error", message: errorText(error) }));
  }, []);
  useEffect(() => { load(); }, [load]);
  const refresh = () => {
    setList((current) => current.state === "ready" ? current : { state: "loading" });
    load();
  };

  // Same probe as Plugins' Test: it starts the command or connects once.
  const check = async (name: string) => {
    setCounts((current) => ({ ...current, [name]: "checking" }));
    try {
      const result = await api<{ ok: boolean; tools?: unknown[]; error?: string; auth?: "required" }>(`/api/mcp/servers/${name}/test`, { method: "POST" });
      const outcome = result.ok ? { tools: result.tools?.length ?? 0 }
        : { error: result.auth === "required" ? t("ide.tools.status.signIn") : result.error ?? t("ide.tools.checkFailed") };
      setCounts((current) => ({ ...current, [name]: outcome }));
    } catch (error) {
      setCounts((current) => ({ ...current, [name]: { error: errorText(error) } }));
    }
  };

  const rows = list.state === "ready" ? mcpRows(list.value, bot.mcpServers) : [];
  const busy = Boolean(bot.busy);
  return (
    <section aria-label={t("connectors.tab.mcp")}>
      <Heading action={(
        <button type="button" aria-label={t("mcp.refreshAria")} title={t("mcp.refreshAria")} onClick={refresh} className="rounded p-0.5 text-ink-tertiary hover:bg-raised hover:text-ink">
          <RefreshCw size={12} />
        </button>
      )}>{t("connectors.tab.mcp")}</Heading>
      {list.state === "loading" && <p className={NOTE}>{t("mcp.loading")}</p>}
      {list.state === "error" && (
        <p role="alert" className={cn(NOTE, "text-danger")}>
          {t("ide.tools.mcpError", { error: list.message })}{" "}
          <button type="button" onClick={refresh} className="underline">{t("connectors.action.retry")}</button>
        </p>
      )}
      {list.state === "ready" && rows.length === 0 && <p className={NOTE}>{t("ide.tools.mcpEmpty")}</p>}
      {rows.length > 0 && (
        <ul className="space-y-0.5">
          {rows.map((row) => {
            const count = counts[row.name];
            return (
              <li key={row.name} className={ROW}>
                {row.transport === "command" ? <Terminal size={13} className="shrink-0 text-ink-tertiary" /> : <Globe size={13} className="shrink-0 text-ink-tertiary" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-ink">{row.name}</div>
                  <div className="truncate text-[11px] text-ink-tertiary">
                    {t(row.transport === "command" ? "ide.tools.transport.command" : "ide.tools.transport.url", { where: row.where || "?" })}
                    {" · "}
                    <span className={cn(row.status === "needs-sign-in" && "text-warning", row.status === "blocked" && "text-danger")}>{t(STATUS_LABEL[row.status])}</span>
                    {count && count !== "checking" && " · "}
                    {count && count !== "checking" && ("tools" in count
                      ? t("ide.tools.toolCount", { count: count.tools })
                      : <span className="text-danger" title={count.error}>{t("ide.tools.checkFailed")}</span>)}
                  </div>
                </div>
                {row.status === "on" && (
                  <button type="button" disabled={count === "checking"} onClick={() => void check(row.name)} className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-ink-secondary hover:bg-raised hover:text-ink disabled:opacity-50">
                    {count === "checking" ? t("ide.tools.checking") : t("ide.tools.check")}
                  </button>
                )}
                <Switch
                  checked={row.mounted}
                  disabled={!row.toggleable || busy}
                  aria-label={t("botAccess.mcpAllow", { name: row.name })}
                  onClick={() => { if (list.state === "ready" && row.toggleable && !busy) onSelect(nextMcpSelection(list.value, bot.mcpServers, row.name)); }}
                  className="shrink-0 disabled:cursor-not-allowed"
                />
              </li>
            );
          })}
        </ul>
      )}
      {busy && rows.length > 0 && <p className={cn(NOTE, "pt-1")}>{t("botAccess.mcpBusy")}</p>}
      {list.state === "ready" && bot.mcpServers != null && rows.length > 0 && (
        <button type="button" disabled={busy} onClick={() => onSelect(null)} className="mx-3 mt-1 text-[11.5px] text-accent hover:underline disabled:opacity-50">
          {t("botAccess.mcpUseAll")}
        </button>
      )}
    </section>
  );
}

interface AppsData {
  connected: string[];
  /** false when the account list could not be read for sure */
  authoritative: boolean;
  /** every tool per service, or null when the listing is unavailable */
  listed: Record<string, unknown[]> | null;
}

function AppsSection({ bot, onGrants }: { bot: Bot; onGrants: (next: Bot["connectorTools"] | null) => void }) {
  const { state } = useStore();
  const configured = state.config?.composio?.configured === true;
  const [data, setData] = useState<Load<AppsData>>({ state: "loading" });
  const [confirmOff, setConfirmOff] = useState<string | null>(null);

  const load = useCallback((force: boolean) => {
    Promise.all([
      preloadConnectedApps(force),
      api<{ services?: Record<string, unknown[]> }>("/api/connectors/tools").then((response) => response.services ?? null).catch(() => null),
    ])
      .then(([inventory, listed]) => setData({
        state: "ready",
        value: {
          connected: Object.entries(inventory.services).filter(([, status]) => status.connected).map(([slug]) => slug),
          authoritative: inventory.authoritative,
          listed,
        },
      }))
      .catch((error: unknown) => setData({ state: "error", message: errorText(error) }));
  }, []);
  useEffect(() => { if (configured) load(false); }, [configured, load]);
  const refresh = () => {
    setData((current) => current.state === "ready" ? current : { state: "loading" });
    load(true);
  };

  const set = (slug: string, on: boolean) => {
    if (data.state !== "ready") return;
    // The first switch off turns "every app" into a list, like the first
    // grant in Access: confirm that before it lands.
    if (!on && bot.connectorTools == null) {
      setConfirmOff(slug);
      return;
    }
    const next = nextConnectorGrants(bot.connectorTools, data.value.connected, slug, on);
    if (next) onGrants(next);
  };

  const rows = data.state === "ready" ? connectorRows(data.value.connected, bot.connectorTools, data.value.listed) : [];
  const off = bot.composio === false;
  return (
    <section aria-label={t("connectors.tab.apps")}>
      <Heading action={configured ? (
        <button type="button" aria-label={t("ide.tools.appsRefresh")} title={t("ide.tools.appsRefresh")} onClick={refresh} className="rounded p-0.5 text-ink-tertiary hover:bg-raised hover:text-ink">
          <RefreshCw size={12} />
        </button>
      ) : undefined}>{t("connectors.tab.apps")}</Heading>
      {!configured ? <p className={NOTE}>{t("ide.tools.appsNotSetUp")}</p>
        : data.state === "loading" ? <p className={NOTE}>{t("ide.tools.appsLoading")}</p>
          : data.state === "error" ? (
            <p role="alert" className={cn(NOTE, "text-danger")}>
              {t("ide.tools.appsError", { error: data.message })}{" "}
              <button type="button" onClick={refresh} className="underline">{t("connectors.action.retry")}</button>
            </p>
          ) : (
            <>
              {!data.value.authoritative && <p className={cn(NOTE, "pb-1 text-warning")}>{t("ide.tools.appsUnsure")}</p>}
              {off && <p className={cn(NOTE, "pb-1")}>{t("ide.tools.appsOff")}</p>}
              {rows.length === 0 ? <p className={NOTE}>{t("ide.tools.appsEmpty")}</p> : (
                <ul className="space-y-0.5">
                  {rows.map((row) => (
                    <li key={row.slug} className={ROW}>
                      <Plug size={13} className="shrink-0 text-ink-tertiary" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-ink">{row.slug}</div>
                        <div className="truncate text-[11px] text-ink-tertiary">
                          {!row.editable ? t("botAccess.grants.custom")
                            : row.level === "all" ? t("botAccess.grants.allTools")
                              : row.level === "none" ? t("botAccess.grants.noTools")
                                : t("botAccess.grants.toolCount", { count: row.toolCount ?? 0 })}
                          {row.level === "all" && row.toolCount !== null && ` · ${t("ide.tools.toolCount", { count: row.toolCount })}`}
                        </div>
                      </div>
                      <Switch
                        checked={!off && row.on}
                        disabled={off || !row.editable || !data.value.authoritative}
                        aria-label={t("ide.tools.appAllow", { name: row.slug })}
                        onClick={() => set(row.slug, !row.on)}
                        className="shrink-0 disabled:cursor-not-allowed"
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
      <ConfirmDialog
        open={confirmOff !== null}
        title={t("ide.tools.firstOffTitle", { name: confirmOff ?? "" })}
        body={t("ide.tools.firstOffBody", { name: confirmOff ?? "" })}
        confirmLabel={t("ide.tools.firstOffConfirm")}
        onCancel={() => setConfirmOff(null)}
        onConfirm={() => {
          const slug = confirmOff;
          setConfirmOff(null);
          if (slug === null || data.state !== "ready") return;
          const next = nextConnectorGrants(bot.connectorTools, data.value.connected, slug, false);
          if (next) onGrants(next);
        }}
      />
    </section>
  );
}
