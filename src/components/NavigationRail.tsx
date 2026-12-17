import { memo, useState, type ReactNode } from "react";
import {
  BookOpen,
  CalendarDays,
  Code2,
  FolderClosed,
  House,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { useStore, type Bot } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { railDestination } from "@/lib/rail-destination";
import { applySkin, readAppearancePreference, type AppearanceMode } from "@/lib/skins";
import { useMediaQuery } from "@/hooks/use-media-query";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { AsterMark } from "./aster/AsterMark";
import { useCaptionChrome } from "./DesktopCapabilities";

export interface NavigationRailProps {
  expanded: boolean;
  onToggleExpanded: () => void;
  onOpenSearch: () => void;
  onNewConversation: () => void;
  activeBot?: Bot;
  unreadCount?: number;
}

/** One destination. Below lg the rail is 60px and shows the icon alone
 * (the label stays as the accessible name); from lg it is a labelled row. */
function NavItem({
  icon,
  label,
  active = false,
  onClick,
  badge,
  expandedState,
  title,
  ariaLabel,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
  badge?: number;
  expandedState?: boolean;
  title?: string;
  /** When the visible label alone would collide with another control. */
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-expanded={expandedState}
      aria-label={ariaLabel}
      title={title ?? label}
      className={cn(
        "aster-nav-item relative flex size-10 items-center justify-center rounded-xl text-ink-secondary transition-colors duration-150 hover:text-ink active:scale-[0.98]",
        "rail-wide:h-10 rail-wide:w-full rail-wide:justify-start rail-wide:gap-3 rail-wide:rounded-2xl rail-wide:px-3.5",
      )}
    >
      {icon}
      <span className="hidden text-[14px] rail-wide:inline">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span
          className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-accent text-[9px] font-bold text-white shadow rail-wide:static rail-wide:ml-auto rail-wide:size-5 rail-wide:text-[10px]"
          aria-label={`${badge} unread messages`}
        >
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </button>
  );
}

/** Folded-to-icons preference, one for the Code view and one for the rest. */
function useRailCollapsed(inIde: boolean): [boolean, (next: boolean) => void] {
  const key = inIde ? "aster.rail.collapsed.ide" : "aster.rail.collapsed";
  const read = (k: string) => {
    try {
      const value = localStorage.getItem(k);
      return value === null ? k.endsWith(".ide") : value === "1";
    } catch {
      return false;
    }
  };
  const [values, setValues] = useState(() => ({ main: read("aster.rail.collapsed"), ide: read("aster.rail.collapsed.ide") }));
  const set = (next: boolean) => {
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {}
    setValues((current) => ({ ...current, [inIde ? "ide" : "main"]: next }));
  };
  return [inIde ? values.ide : values.main, set];
}

const utility =
  "flex size-9 items-center justify-center rounded-xl text-ink-secondary transition-colors duration-150 hover:bg-raised-hover hover:text-ink active:scale-95";

export const NavigationRail = memo(function NavigationRail({
  expanded,
  onToggleExpanded,
  onOpenSearch,
  onNewConversation,
  unreadCount = 0,
}: NavigationRailProps) {
  const { state, dispatch } = useStore();
  // Desktop app on this computer only: the IDE runs shells and edits files.
  const ideAvailable = Boolean(window.ogb?.ide) && window.ogb?.remoteClient?.active !== true;
  const [appearance, setAppearance] = useState<AppearanceMode | string>(() => readAppearancePreference());
  // From lg the rail is a labelled sidebar (the rail-wide: variant) unless
  // the person folded it to icons. The Code view keeps its own choice and
  // starts folded: the editor needs the width more than the labels do.
  const wideScreen = useMediaQuery("(min-width: 1024px)");
  const inIde = state.activeView === "ide";
  const [collapsed, setCollapsed] = useRailCollapsed(inIde);
  const wide = wideScreen && !collapsed;

  const cycleAppearance = () => {
    let next: AppearanceMode = "system";
    if (appearance === "system") next = "dark";
    else if (appearance === "dark") next = "light";
    else next = "system";
    setAppearance(next);
    applySkin(next);
  };

  const { dragClass } = useCaptionChrome();

  const here = railDestination(state, expanded);

  const goHome = () => {
    if (state.activeView !== "chat") dispatch({ type: "showChat" });
    if (expanded) onToggleExpanded();
  };

  // From another view the first click brings the chat back, list open.
  const goChat = () => {
    if (state.activeView === "chat") return onToggleExpanded();
    dispatch({ type: "showChat" });
    if (!expanded) onToggleExpanded();
  };

  return (
    <nav
      aria-label="Application navigation rail"
      data-rail-collapsed={collapsed ? "" : undefined}
      className={cn(
        "aster-nav glass-rail z-30 flex h-full w-[60px] shrink-0 select-none flex-col items-center justify-between py-3.5",
        "rail-wide:w-[232px] rail-wide:items-stretch rail-wide:px-3 rail-wide:pb-4 rail-wide:pt-5",
        // the rail's empty space drags the frameless window; its controls stay clickable
        dragClass,
      )}
    >
      <div className="flex flex-col items-center gap-2.5 rail-wide:items-stretch rail-wide:gap-1.5">
        <button
          type="button"
          onClick={goHome}
          aria-label="ASTER home"
          title="ASTER"
          className="group flex size-10 items-center justify-center rounded-2xl transition-transform duration-200 hover:scale-105 active:scale-95 rail-wide:mb-5 rail-wide:h-auto rail-wide:w-auto rail-wide:justify-start rail-wide:gap-2.5 rail-wide:px-3 rail-wide:hover:scale-100"
        >
          <AsterMark size={26} className="drop-shadow-[0_2px_6px_rgb(110_120_240/0.45)]" />
          <span className="hidden text-[20px] font-medium tracking-tight text-ink rail-wide:inline">Aster</span>
        </button>
        {wideScreen && (
          <button
            type="button"
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-pressed={collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(utility, "rail-wide:absolute rail-wide:right-3 rail-wide:top-5")}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>
        )}

        <div className="my-1 h-px w-6 bg-hairline/30 rail-wide:hidden" />

        <NavItem
          icon={<House size={18} />}
          label="Home"
          active={here === "home"}
          onClick={goHome}
        />
        <NavItem
          icon={<MessageSquare size={18} />}
          label="Chat"
          title={`${t("sidebar.aria") || "Agent Chats"}${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
          active={here === "chat"}
          expandedState={expanded}
          onClick={goChat}
          badge={unreadCount}
        />
        <NavItem
          icon={<FolderClosed size={18} />}
          label="Projects"
          title="Projects: the team map"
          active={here === "projects"}
          onClick={() => dispatch(state.activeView === "team-map" ? { type: "showChat" } : { type: "showTeamMap" })}
        />
        {ideAvailable && (
          <NavItem
            icon={<Code2 size={18} />}
            label="Code"
            title="Code: ASTER IDE"
            active={here === "code"}
            onClick={() => {
              if (state.activeView === "ide") return dispatch({ type: "showChat" });
              // Its own window where the desktop build has one; the in-app
              // view remains for builds whose main process predates it.
              const open = window.ogb?.ide?.openWindow;
              if (!open) return dispatch({ type: "showIde" });
              void open().then((opened) => { if (!opened) dispatch({ type: "showIde" }); }, () => dispatch({ type: "showIde" }));
            }}
          />
        )}
        <NavItem
          icon={<BookOpen size={18} />}
          label="Knowledge"
          title="Knowledge: tools, skills and connectors"
          active={here === "knowledge"}
          onClick={() => dispatch({ type: "togglePlugins", open: true })}
        />
        <NavItem
          icon={<Settings size={18} />}
          label="Settings"
          // The profile menu has a "Settings" item; keep the rail's own name.
          ariaLabel="Open settings"
          title="Settings (⌘,)"
          active={here === "settings"}
          onClick={() => dispatch({ type: "toggleAppSettings", open: true })}
        />
      </div>

      <div className="flex flex-col items-center gap-2 rail-wide:items-stretch rail-wide:gap-3">
        <div className="flex flex-col items-center gap-2 rail-wide:flex-row rail-wide:justify-between rail-wide:px-1.5">
          <button type="button" onClick={onNewConversation} aria-label="New conversation" title="New conversation (⌘N)" className={utility}>
            <Plus size={18} />
          </button>
          <button type="button" onClick={onOpenSearch} aria-label="Search or command palette" title="Search / Command Palette (⌘K)" className={utility}>
            <Search size={17} />
          </button>
          <button
            type="button"
            onClick={() => dispatch(state.activeView === "routines" ? { type: "showChat" } : { type: "showRoutines" })}
            aria-label="Routines and automations"
            aria-pressed={state.activeView === "routines"}
            title="Routines & Automations"
            className={cn(utility, state.activeView === "routines" && "bg-raised text-accent")}
          >
            <CalendarDays size={17} />
          </button>
          <button type="button" onClick={cycleAppearance} aria-label="Toggle theme appearance" title={`Appearance: ${appearance} (Click to toggle)`} className={utility}>
            {appearance === "light" ? <Sun size={17} /> : appearance === "dark" ? <Moon size={17} /> : <Monitor size={17} />}
          </button>
        </div>

        {/* The Agent Chats sidebar carries its own profile row while open. */}
        {!expanded && (
          <div className="aster-nav-profile relative mt-1 rail-wide:mt-0">
            <SidebarProfileMenu compact={!wide} />
          </div>
        )}
      </div>
    </nav>
  );
});
