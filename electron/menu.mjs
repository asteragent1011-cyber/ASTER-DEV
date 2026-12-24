// The application menu. It exists for two reasons: the Server submenu,
// where the user switches between the local server and paired remote ones,
// and the macOS Preferences… item (Electron has no role for it, so it is
// built explicitly). Everything else is Electron's standard roles so macOS
// keeps Edit/Window and Windows/Linux get the same items under a visible bar.
import { Menu } from "electron";
import { CHANNEL } from "./app-channel.mjs";
import { platform } from "./platform/index.mjs";

/** The product name people see in the menu bar and About panel. */
export const APP_DISPLAY_NAME = CHANNEL.displayName;

/**
 * @param {object} input
 * @param {{ id: string, name: string, origin: string }[]} input.environments
 * @param {string} input.activeId  "local" or an environment id
 * @param {(id: string) => void} input.onSwitch
 * @param {() => void} input.onAddFromClipboard
 * @param {() => void} input.onConnect
 * @param {(id: string) => void} input.onForget
 * @param {() => void} input.onOpenSettings
 * @param {() => void} [input.onCopyFromRelease] ASTER Dev only
 * @param {boolean} [input.hasAppMenu] the macOS app-name menu; platform.window.hasAppMenu
 */
export function buildApplicationMenu({ environments, activeId, onSwitch, onAddFromClipboard, onConnect, onForget, onOpenSettings, onCopyFromRelease, hasAppMenu = platform.window.hasAppMenu }) {
  const active = environments.find((e) => e.id === activeId) ?? null;
  const server = {
    label: "Server",
    submenu: [
      { label: "Local (this computer)", type: "radio", checked: !active, click: () => onSwitch("local") },
      ...environments.map((e) => ({
        label: `${e.name} — ${new URL(e.origin).host}`,
        type: "radio",
        checked: e.id === activeId,
        click: () => onSwitch(e.id),
      })),
      { type: "separator" },
      { label: "Connect to a server…", click: onConnect },
      { label: "Add Server from Copied Pairing Link…", click: () => onAddFromClipboard() },
      {
        label: active ? `Forget “${active.name}”` : "Forget Server",
        enabled: Boolean(active),
        click: () => active && onForget(active.id),
      },
    ],
  };
  const template = [
    // app.name is "aster" (it names the userData folder; identity-migrate.mjs
    // carries the old "openmausbot" one over); the menu says ASTER instead.
    ...(hasAppMenu ? [{ label: APP_DISPLAY_NAME, submenu: [{ role: "about", label: `About ${APP_DISPLAY_NAME}` }, { label: "Preferences…", accelerator: "CmdOrCtrl+,", click: () => onOpenSettings() }, ...(onCopyFromRelease ? [{ label: "Copy Data from ASTER…", click: () => onCopyFromRelease() }] : []), { type: "separator" }, { role: "hide", label: `Hide ${APP_DISPLAY_NAME}` }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit", label: `Quit ${APP_DISPLAY_NAME}` }] }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    server,
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  return Menu.buildFromTemplate(template);
}
