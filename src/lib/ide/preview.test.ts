import { describe, expect, it } from "vitest";

import { createLocalUrlWatcher, localServerUrls, normalizeLocalUrl, previewLabel } from "./preview";

describe("local server addresses", () => {
  it("finds addresses on this computer only", () => {
    expect(localServerUrls("  ➜ Local: http://localhost:5173/\n remote https://example.com:443 http://127.0.0.1:8080")).toEqual(["http://localhost:5173/", "http://127.0.0.1:8080/"]);
  });

  it("reads through colour codes and hyperlinks", () => {
    expect(localServerUrls("\u001b[32m➜\u001b[39m  Local:   \u001b[36mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m\n")).toEqual(["http://localhost:5173/"]);
    expect(localServerUrls("\u001b]8;;http://localhost:3000\u0007open\u001b]8;;\u0007 at http://localhost:3000\n")).toEqual(["http://localhost:3000/"]);
  });

  it("turns every-interface binds into loopback", () => {
    expect(localServerUrls("Listening on http://0.0.0.0:8000 and http://[::]:9000/app")).toEqual(["http://127.0.0.1:8000/", "http://[::1]:9000/app"]);
    expect(localServerUrls("at http://[::1]:4000/")).toEqual(["http://[::1]:4000/"]);
  });

  it("drops sentence punctuation and keeps paths and queries", () => {
    expect(localServerUrls("Ready on http://localhost:3000.")).toEqual(["http://localhost:3000/"]);
    expect(localServerUrls("(see http://127.0.0.1:8888/lab?token=abc)")).toEqual(["http://127.0.0.1:8888/lab?token=abc"]);
  });

  it("refuses addresses without a usable port, with user info, or off this computer", () => {
    expect(localServerUrls("http://localhost/ http://localhost:0/ http://localhost:70000/")).toEqual([]);
    expect(normalizeLocalUrl("http://user:pw@localhost:3000/")).toBeNull();
    expect(normalizeLocalUrl("http://localhost.evil.test:3000/")).toBeNull();
    expect(normalizeLocalUrl("http://127.0.0.2:3000/")).toBeNull();
    expect(normalizeLocalUrl("file://localhost:3000/")).toBeNull();
  });
});

describe("terminal watcher", () => {
  it("joins an address split across chunks and reports it once its line ends", () => {
    const watch = createLocalUrlWatcher();
    expect(watch.push("  Local: http://local")).toBeNull();
    expect(watch.push("host:\u001b[1m51")).toBeNull();
    expect(watch.push("73\u001b[22m/\r\n")).toBe("http://localhost:5173/");
    expect(watch.push("ordinary output\n")).toBeNull();
  });

  it("reports the newest address of a chunk", () => {
    const watch = createLocalUrlWatcher();
    expect(watch.push("http://localhost:3000\nhttp://localhost:3001\n")).toBe("http://localhost:3001/");
  });
});

describe("preview label", () => {
  it("shows host and path, never the query", () => {
    expect(previewLabel("http://localhost:5173/")).toBe("localhost:5173");
    expect(previewLabel("http://127.0.0.1:8888/lab?token=abc")).toBe("127.0.0.1:8888/lab");
  });
});
