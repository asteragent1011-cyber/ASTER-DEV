import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createIdePreviewHost, idePreviewUrl } = require("./ide-preview.cjs");

test("preview addresses stay on this computer", () => {
  assert.equal(idePreviewUrl("http://localhost:5173/").host, "localhost:5173");
  assert.doesNotThrow(() => idePreviewUrl("http://127.0.0.1:3000/app?x=1"));
  assert.doesNotThrow(() => idePreviewUrl("http://[::1]:3000/"));
  assert.doesNotThrow(() => idePreviewUrl("https://localhost:8443/"));
  assert.throws(() => idePreviewUrl("https://example.com/"), /this computer/);
  assert.throws(() => idePreviewUrl("http://example.com:3000/"), /HTTPS or the local VM/);
  assert.throws(() => idePreviewUrl("http://user:pw@localhost:3000/"), /user info/);
  assert.throws(() => idePreviewUrl("file:///etc/passwd"));
  assert.throws(() => idePreviewUrl("javascript:alert(1)"));
  assert.throws(() => idePreviewUrl(42));
});

function fixture() {
  const views = [];
  const notes = [];
  const external = [];
  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.url = "";
      this.closed = false;
      this.reloads = 0;
      this.session = {
        setPermissionCheckHandler: (handler) => { this.permissionCheck = handler; },
        setPermissionRequestHandler: (handler) => { this.permissionRequest = handler; },
      };
    }
    setWindowOpenHandler(handler) { this.windowOpenHandler = handler; }
    async loadURL(url) { this.url = url; }
    reload() { this.reloads += 1; }
    async capturePage() { return { isEmpty: () => false, toPNG: () => Buffer.from("png") }; }
    isDestroyed() { return this.closed; }
    close() { this.closed = true; }
  }
  class FakeView {
    constructor(options) {
      this.options = options;
      this.webContents = new FakeWebContents();
      this.visible = null;
      views.push(this);
    }
    setBounds(bounds) { this.bounds = bounds; }
    setVisible(visible) { this.visible = visible; }
  }
  const makeOwner = () => {
    const owner = new EventEmitter();
    owner.children = [];
    owner.webContents = new EventEmitter();
    owner.contentView = {
      addChildView: (view) => owner.children.push(view),
      removeChildView: (view) => { owner.children = owner.children.filter((child) => child !== view); },
    };
    owner.getContentSize = () => [1200, 800];
    owner.isDestroyed = () => false;
    return owner;
  };
  const host = createIdePreviewHost({
    createView: (options) => new FakeView(options),
    openExternal: (url) => external.push(url),
    notify: (owner, state) => notes.push({ owner, state }),
    partitionPrefix: "aster-test-preview",
  });
  return { host, views, notes, external, makeOwner };
}

const bounds = { x: 300, y: 40, width: 600, height: 500 };

test("one sandboxed, hidden-until-laid-out view per window, reused for the next address", async () => {
  const { host, views, makeOwner } = fixture();
  const owner = makeOwner();
  const state = host.open(owner, "http://localhost:5173/", bounds);
  assert.deepEqual(state, { open: true, url: "http://localhost:5173/", title: "", status: "loading" });
  assert.equal(views.length, 1);
  const [view] = views;
  const prefs = view.options.webPreferences;
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.match(prefs.partition, /^aster-test-preview-\d+$/);
  assert.equal(view.visible, false);
  assert.deepEqual(owner.children, [view]);
  await Promise.resolve();
  assert.equal(view.webContents.url, "http://localhost:5173/");

  assert.equal(host.layout(owner, { x: 10, y: 10, width: 5000, height: 300 }, true), true);
  assert.deepEqual(view.bounds, { x: 10, y: 10, width: 1190, height: 300 });
  assert.equal(view.visible, true);

  host.open(owner, "http://127.0.0.1:8080/", bounds);
  assert.equal(views.length, 1);
  await Promise.resolve();
  assert.equal(view.webContents.url, "http://127.0.0.1:8080/");

  // another window gets its own view and session
  host.open(makeOwner(), "http://localhost:5173/", bounds);
  assert.equal(views.length, 2);
  assert.notEqual(views[1].options.webPreferences.partition, prefs.partition);
});

test("refuses remote addresses before creating anything", () => {
  const { host, views, makeOwner } = fixture();
  assert.throws(() => host.open(makeOwner(), "https://example.com/", bounds), /this computer/);
  assert.equal(views.length, 0);
});

test("no permissions, no popups, no leaving the origin", () => {
  const { host, views, external, makeOwner } = fixture();
  host.open(makeOwner(), "http://localhost:5173/", bounds);
  const contents = views[0].webContents;
  assert.equal(contents.permissionCheck(null, "media", "http://localhost:5173"), false);
  let granted;
  contents.permissionRequest(null, "notifications", (value) => { granted = value; });
  assert.equal(granted, false);

  assert.deepEqual(contents.windowOpenHandler({ url: "https://docs.example/" }), { action: "deny" });
  assert.deepEqual(contents.windowOpenHandler({ url: "file:///etc/passwd" }), { action: "deny" });
  assert.deepEqual(external, ["https://docs.example/"]);

  const navigate = (name, target) => {
    let prevented = false;
    contents.emit(name, { preventDefault: () => { prevented = true; } }, target);
    return prevented;
  };
  assert.equal(navigate("will-navigate", "http://localhost:5173/about"), false);
  assert.equal(navigate("will-navigate", "http://localhost:9999/"), true);
  assert.equal(navigate("will-navigate", "javascript:alert(1)"), true);
  assert.equal(navigate("will-redirect", "https://elsewhere.example/"), true);
  assert.deepEqual(external, ["https://docs.example/", "http://localhost:9999/"]);
});

test("reports loading, failures, titles and in-origin navigation", () => {
  const { host, views, notes, makeOwner } = fixture();
  const owner = makeOwner();
  host.open(owner, "http://localhost:3000/", bounds);
  const contents = views[0].webContents;
  contents.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://localhost:3000/", true);
  assert.deepEqual(host.state(owner), { open: true, url: "http://localhost:3000/", title: "", status: "error", error: "ERR_CONNECTION_REFUSED" });
  contents.emit("did-start-loading");
  contents.emit("did-navigate", {}, "http://localhost:3000/docs");
  contents.emit("page-title-updated", {}, "Docs");
  contents.emit("did-stop-loading");
  assert.deepEqual(host.state(owner), { open: true, url: "http://localhost:3000/docs", title: "Docs", status: "ready" });
  assert.equal(notes.at(-1).owner, owner);
  assert.deepEqual(notes.at(-1).state, host.state(owner));
});

test("reload, browser, capture and close act on the window's own preview", async () => {
  const { host, views, external, notes, makeOwner } = fixture();
  const owner = makeOwner();
  assert.equal(host.reload(owner), false);
  await assert.rejects(host.capture(owner), /No preview/);
  host.open(owner, "http://localhost:3000/", bounds);
  assert.equal(host.reload(owner), true);
  assert.equal(views[0].webContents.reloads, 1);
  assert.equal(host.openInBrowser(owner), true);
  assert.deepEqual(external, ["http://localhost:3000/"]);
  assert.equal(String(await host.capture(owner)), "png");
  assert.equal(host.close(owner), true);
  assert.equal(views[0].webContents.closed, true);
  assert.deepEqual(owner.children, []);
  assert.deepEqual(notes.at(-1).state, { open: false });
  assert.equal(host.layout(owner, bounds, true), false);
});

test("the window's reload, crash or close takes the preview down", () => {
  const { host, views, makeOwner } = fixture();
  const owner = makeOwner();
  host.open(owner, "http://localhost:3000/", bounds);
  owner.webContents.emit("did-start-navigation", {}, "x", true, true);
  assert.equal(views[0].webContents.closed, false, "in-page navigation keeps it");
  owner.webContents.emit("did-start-navigation", {}, "x", false, true);
  assert.equal(views[0].webContents.closed, true);

  host.open(owner, "http://localhost:3000/", bounds);
  owner.webContents.emit("render-process-gone");
  assert.equal(views[1].webContents.closed, true);

  host.open(owner, "http://localhost:3000/", bounds);
  owner.emit("closed");
  assert.equal(views[2].webContents.closed, true);
  assert.equal(owner.webContents.listenerCount("did-start-navigation"), 1);
});

test("closeAll clears every window", () => {
  const { host, views, makeOwner } = fixture();
  host.open(makeOwner(), "http://localhost:3000/", bounds);
  host.open(makeOwner(), "http://localhost:3001/", bounds);
  host.closeAll();
  assert.equal(views.every((view) => view.webContents.closed), true);
});
