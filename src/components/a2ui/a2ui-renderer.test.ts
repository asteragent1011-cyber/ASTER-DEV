import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { A2uiSurface } from "../../../shared/a2ui/surface";
import { A2uiSurfaceRenderer } from "./A2uiSurfaceRenderer";
import { failingChecks, formatDate, formatTemplate, resolveValue, safeOpenUrl } from "./evaluate";

const ctx = (model: Record<string, unknown>, scope = "") => ({ model, scope });

describe("A2UI evaluation", () => {
  it("resolves bindings, template scopes and formatString", () => {
    const model = { user: { name: "Sam" }, items: [{ title: "Run" }, { title: "Read" }], n: 3 };
    expect(resolveValue({ "@path": "/user/name" }, ctx(model))).toBe("Sam");
    expect(resolveValue({ "@path": "title" }, ctx(model, "/items/1"))).toBe("Read");
    expect(formatTemplate("Hi ${/user/name}, ${pluralize(value: ${/n}, one: 'one task', other: 'tasks')} left", ctx(model))).toBe("Hi Sam, tasks left");
    expect(formatTemplate("literal \\${not} here", ctx(model))).toBe("literal ${not} here");
  });

  it("runs the catalog checks, refusing unsafe regex instead of running it", () => {
    const model = { zip: "12345", email: "a@b.co", agree: false };
    const rules = [
      { condition: { "@call": "regex", args: { value: { "@path": "/zip" }, pattern: "^[0-9]{5}$" } }, message: "zip" },
      { condition: { "@call": "email", args: { value: { "@path": "/email" } } }, message: "email" },
      { condition: { "@path": "/agree" }, message: "agree" },
      { condition: { "@call": "regex", args: { value: "aaaa", pattern: "(a+)+$" } }, message: "unsafe" },
    ];
    expect(failingChecks(rules, ctx(model))).toEqual(["agree", "unsafe"]);
  });

  it("formats TR35 dates and only opens http(s) URLs", () => {
    expect(formatDate("2026-01-16", "yyyy-MM-dd")).toBe("2026-01-16");
    expect(formatDate("2026-01-16T14:30:00", "HH:mm")).toBe("14:30");
    expect(safeOpenUrl("https://example.com/x")).toBe("https://example.com/x");
    expect(safeOpenUrl("javascript:alert(1)")).toBeNull();
    expect(safeOpenUrl("data:text/html,hi")).toBeNull();
  });
});

describe("A2uiSurfaceRenderer", () => {
  const surface: A2uiSurface = {
    version: "1.0",
    surfaceId: "s",
    catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
    components: [
      { id: "root", component: "Card", child: "col" },
      { id: "col", component: "Column", children: ["title", "list", "pic", "bad", "go"] },
      { id: "title", component: "Text", text: "**Today** <script>alert(1)</script>" },
      { id: "list", component: "List", children: { componentId: "row", path: "/habits" } },
      { id: "row", component: "CheckBox", label: { "@path": "name" }, value: { "@path": "done" } },
      { id: "pic", component: "Image", url: "https://example.com/a.png", description: "chart" },
      { id: "bad", component: "Image", url: "javascript:alert(1)" },
      { id: "go_label", component: "Text", text: "Save" },
      { id: "go", component: "Button", child: "go_label", action: { event: { name: "save" } } },
    ],
    dataModel: { habits: [{ name: "Walk", done: true }, { name: "Stretch", done: false }] },
  };

  it("draws catalog components from data, never agent HTML", () => {
    const html = renderToStaticMarkup(createElement(A2uiSurfaceRenderer, { surface, readOnly: false, onEvent: () => {}, onOpenUrl: () => {} }));
    expect(html).toContain("<strong");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Walk");
    expect(html).toContain("Stretch");
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain('src="https://example.com/a.png"');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Save");
  });

  it("locks a submitted card on what was submitted", () => {
    const html = renderToStaticMarkup(createElement(A2uiSurfaceRenderer, {
      surface: { ...surface, resolvedAction: { actionName: "save", dataModel: { habits: [{ name: "Walk", done: false }] }, resolvedAt: 1 } },
      readOnly: true,
      onEvent: () => {},
      onOpenUrl: () => {},
    }));
    expect(html).not.toContain("Stretch");
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  describe("ide.open buttons", () => {
    const filesSurface: A2uiSurface = {
      ...surface,
      components: [
        { id: "root", component: "Column", children: ["ok", "bad"] },
        { id: "ok_label", component: "Text", text: "sum.ts:4" },
        { id: "ok", component: "Button", child: "ok_label", action: { functionCall: { "@call": "ide.open", args: { path: { "@path": "/file" }, line: 4 } } } },
        { id: "bad_label", component: "Text", text: "outside" },
        { id: "bad", component: "Button", child: "bad_label", action: { functionCall: { "@call": "ide.open", args: { path: "../secret" } } } },
      ],
      dataModel: { file: "src/sum.ts" },
    };
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map((match) => match[0]);

    it("opens the resolved file inside the IDE and refuses one outside the workspace", () => {
      const html = renderToStaticMarkup(createElement(A2uiSurfaceRenderer, { surface: filesSurface, readOnly: true, onEvent: () => {}, onOpenUrl: () => {}, onOpenFile: () => {} }));
      const [ok, bad] = buttons(html);
      // a submitted card still opens files: ide.open never goes to the bot
      expect(ok).not.toContain('disabled=""');
      expect(ok).toContain("src/sum.ts:4");
      expect(bad).toContain('disabled=""');
    });

    it("stays off outside the IDE", () => {
      const html = renderToStaticMarkup(createElement(A2uiSurfaceRenderer, { surface: filesSurface, readOnly: false, onEvent: () => {}, onOpenUrl: () => {} }));
      for (const button of buttons(html)) expect(button).toContain('disabled=""');
      expect(html).toContain("Opens in the ASTER IDE");
    });
  });
});
