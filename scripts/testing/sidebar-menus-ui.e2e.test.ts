import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { resolveAgentBrowserBinary } from "../../server/browser-engine.ts";
import { waitForExit } from "../../server/testing/cleanup.ts";
import { runControlOmb } from "../control-omb.ts";
import { UI_TOOLS_DIR } from "./control-omb-ui.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const binary = resolveAgentBrowserBinary({ dataDir: UI_TOOLS_DIR, env: process.env });
const enabled = process.env.ASTER_UI_E2E === "1" || Boolean(binary);
if (!enabled) console.info("skipping sidebar menus UI e2e: set ASTER_UI_E2E=1 to install the pinned browser");

// The avatar column is 80px wide and its header menus are 160px or more. The
// app's wrapper around the sidebar once clipped them at the column's edge,
// which the sidebar-only fixture (sidebar-attention-ui-smoke.cjs) cannot see.
(enabled ? it : it.skip)("shows the avatar column's header menus in full over the chat", async () => {
  let child: ChildProcess | undefined;
  let info: { ui: string } | undefined;
  try {
    let stdout = "", stderr = "";
    child = spawn(process.execPath, ["--experimental-strip-types", join(ROOT, "scripts/control-omb.ts"), "ui", "launch"], {
      cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk: Buffer) => { stdout += String(chunk); });
    child.stderr!.on("data", (chunk: Buffer) => { stderr += String(chunk); });
    child.on("error", error => { stderr += error.message; });
    await expect.poll(() => {
      if (child!.exitCode !== null || child!.signalCode !== null) throw new Error(`UI launcher exited: ${stderr}`);
      try { info = JSON.parse(stdout); return Boolean(info?.ui); } catch { return false; }
    }, { timeout: binary ? 180_000 : 600_000, interval: 250 }).toBe(true);
    const ui = (verb: string, ...args: string[]) => runControlOmb(["ui", verb, "--ui", info!.ui, ...args]) as Promise<Record<string, any>>;
    const evaluate = async (js: string) => (await ui("eval", "--js", js)).result;
    const sidebarWidth = () => evaluate("document.querySelector('[data-sidebar]')?.getBoundingClientRect().width ?? 0");

    await expect.poll(() => evaluate("Boolean(document.querySelector('[data-sidebar]'))"), { timeout: 15_000 }).toBe(true);
    if (await sidebarWidth() === 0) await ui("click", "--name", "Chat");
    await evaluate("(() => { document.querySelector('[data-sidebar] button[aria-label=\"Collapse sidebar to avatars\"]').click(); return true; })()");
    await expect.poll(sidebarWidth, { timeout: 5_000 }).toBe(80);

    const menu = "document.querySelector('[data-sidebar] .glass-panel.absolute')";
    for (const name of ["Choose sidebar density", "Active Threads", "New or share"]) {
      await evaluate(`(() => { document.querySelector('[data-sidebar] button[aria-label="${name}"]').click(); return true; })()`);
      // Hit-test the far corner: layout alone reports a clipped menu as full size.
      await expect.poll(() => evaluate(`(() => {
        const menu = ${menu};
        if (!menu) return "no menu";
        const { right, top } = menu.getBoundingClientRect();
        return menu.contains(document.elementFromPoint(right - 12, top + 12)) ? "visible" : "clipped";
      })()`), { timeout: 5_000, message: name }).toBe("visible");
      await evaluate(`(() => { ${menu}.previousElementSibling.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); return true; })()`);
      await expect.poll(() => evaluate(`Boolean(${menu})`), { timeout: 5_000 }).toBe(false);
    }
  } finally {
    await waitForExit(child, { signal: "SIGINT", graceMs: 30_000 });
  }
}, binary ? 240_000 : 720_000);
