// The ASTER IDE's live preview: one native WebContentsView per window,
// showing a dev server on this computer beside the editor. The address goes
// through the desktop viewer's URL check (desktop-viewer.cjs) and must stay
// on loopback. The page gets a private in-memory session, no permissions,
// no popups and cannot leave its origin; other web links open in the
// system browser, as in the desktop viewer.
const { desktopViewerUrl, sameDesktopViewerOrigin } = require("./desktop-viewer.cjs");
const { normalizeDesktopWorkspaceBounds } = require("./desktop-workspace.cjs");

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function idePreviewUrl(rawUrl) {
  const url = desktopViewerUrl(rawUrl);
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error("The preview only shows pages served by this computer");
  }
  return url;
}

/**
 * @param {{
 *   createView: (options: object) => any,
 *   openExternal: (url: string) => unknown,
 *   notify: (owner: any, state: object) => void,
 *   partitionPrefix: string,
 * }} options
 */
function createIdePreviewHost({ createView, openExternal, notify, partitionPrefix }) {
  /** @type {Map<any, { view: any, origin: string, url: string, title: string, status: string, error?: string }>} */
  const entries = new Map();
  const watched = new WeakSet();
  let partitionCounter = 0;

  const stateOf = (entry) => ({
    open: true,
    url: entry.url,
    title: entry.title,
    status: entry.status,
    ...(entry.error ? { error: entry.error } : {}),
  });
  const emit = (owner, entry) => {
    if (entries.get(owner) === entry) notify(owner, stateOf(entry));
  };

  function close(owner) {
    const entry = entries.get(owner);
    if (!entry) return false;
    entries.delete(owner);
    try { entry.view.setVisible(false); } catch { /* owner gone */ }
    try { owner.contentView.removeChildView(entry.view); } catch { /* owner gone */ }
    try {
      if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close({ waitForBeforeUnload: false });
    } catch { /* already closed */ }
    notify(owner, { open: false });
    return true;
  }

  // A native view outlives the renderer's DOM: a reload, a crash or the
  // window closing takes the preview down with it.
  function watchOwner(owner) {
    if (watched.has(owner)) return;
    watched.add(owner);
    owner.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) close(owner);
    });
    owner.webContents.on("render-process-gone", () => close(owner));
    owner.once("closed", () => close(owner));
  }

  function secure(owner, entry) {
    const contents = entry.view.webContents;
    contents.session.setPermissionCheckHandler(() => false);
    contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    const external = (target) => {
      try {
        void openExternal(desktopViewerUrl(target).toString());
      } catch {
        // not a web address: stays blocked
      }
    };
    contents.setWindowOpenHandler(({ url }) => {
      external(url);
      return { action: "deny" };
    });
    contents.on("will-navigate", (event, target) => {
      if (sameDesktopViewerOrigin(target, entry.origin)) return;
      event.preventDefault();
      external(target);
    });
    contents.on("will-redirect", (event, target) => {
      if (!sameDesktopViewerOrigin(target, entry.origin)) event.preventDefault();
    });
    contents.on("did-start-loading", () => {
      entry.status = "loading";
      delete entry.error;
      emit(owner, entry);
    });
    contents.on("did-stop-loading", () => {
      if (entry.status === "loading") entry.status = "ready";
      emit(owner, entry);
    });
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      entry.status = "error";
      entry.error = String(description || "The page did not load");
      emit(owner, entry);
    });
    const followUrl = (_event, url) => {
      if (sameDesktopViewerOrigin(url, entry.origin)) entry.url = url;
      emit(owner, entry);
    };
    contents.on("did-navigate", followUrl);
    contents.on("did-navigate-in-page", followUrl);
    contents.on("page-title-updated", (_event, title) => {
      entry.title = String(title).slice(0, 200);
      emit(owner, entry);
    });
    contents.on("render-process-gone", () => {
      entry.status = "error";
      entry.error = "The page stopped";
      emit(owner, entry);
    });
  }

  return {
    /** Show `rawUrl` in the window's preview, creating it on first use. */
    open(owner, rawUrl, rawBounds) {
      if (!owner || owner.isDestroyed()) throw new Error("The ASTER window is unavailable");
      const url = idePreviewUrl(rawUrl);
      const bounds = normalizeDesktopWorkspaceBounds(rawBounds, owner.getContentSize());
      let entry = entries.get(owner);
      if (!entry) {
        const view = createView({
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
            // no persist: prefix, so cookies and storage die with the view
            partition: `${partitionPrefix}-${++partitionCounter}`,
          },
        });
        entry = { view, origin: url.origin, url: url.toString(), title: "", status: "loading" };
        entries.set(owner, entry);
        watchOwner(owner);
        secure(owner, entry);
        view.setBounds(bounds);
        // The renderer shows it once its pane has settled (layout).
        view.setVisible(false);
        owner.contentView.addChildView(view);
      }
      entry.origin = url.origin;
      entry.url = url.toString();
      entry.title = "";
      entry.status = "loading";
      delete entry.error;
      emit(owner, entry);
      const opened = entry;
      void opened.view.webContents.loadURL(url.toString()).catch(() => {
        // did-fail-load reports it
      });
      return stateOf(opened);
    },

    layout(owner, rawBounds, visible) {
      const entry = entries.get(owner);
      if (!entry) return false;
      entry.view.setBounds(normalizeDesktopWorkspaceBounds(rawBounds, owner.getContentSize()));
      entry.view.setVisible(visible === true);
      return true;
    },

    reload(owner) {
      const entry = entries.get(owner);
      if (!entry) return false;
      entry.view.webContents.reload();
      return true;
    },

    /** The page shown now, in the system browser. */
    openInBrowser(owner) {
      const entry = entries.get(owner);
      if (!entry) return false;
      void openExternal(idePreviewUrl(entry.url).toString());
      return true;
    },

    /** A PNG of what the preview shows, for the assistant. */
    async capture(owner) {
      const entry = entries.get(owner);
      if (!entry) throw new Error("No preview is open");
      const image = await entry.view.webContents.capturePage();
      if (image.isEmpty()) throw new Error("The preview has nothing to capture yet");
      return image.toPNG();
    },

    state(owner) {
      const entry = entries.get(owner);
      return entry ? stateOf(entry) : { open: false };
    },

    close,

    closeAll() {
      for (const owner of entries.keys()) close(owner);
    },
  };
}

module.exports = { createIdePreviewHost, idePreviewUrl };
