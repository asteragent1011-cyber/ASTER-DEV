// Monaco, served from this app's own bundle: @monaco-editor/react would
// otherwise fetch it from a CDN. Workers are Vite worker chunks, so the
// editor makes no network request in a packaged build.
import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import CssWorker from "monaco-editor/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/language/html/html.worker?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker?worker";

declare global {
  interface Window {
    MonacoEnvironment?: { getWorker(workerId: string, label: string): Worker };
  }
}

let configured = false;

export function setupMonaco(): typeof monaco {
  if (configured) return monaco;
  configured = true;
  window.MonacoEnvironment = {
    getWorker(_workerId, label) {
      if (label === "json") return new JsonWorker();
      if (label === "css" || label === "scss" || label === "less") return new CssWorker();
      if (label === "html" || label === "handlebars" || label === "razor") return new HtmlWorker();
      if (label === "typescript" || label === "javascript") return new TsWorker();
      return new EditorWorker();
    },
  };
  loader.config({ monaco });
  return monaco;
}

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Relative luminance of a #rrggbb colour (anything else counts as dark). */
function luminance(color: string): number {
  const match = /^#?([0-9a-f]{6})/i.exec(color);
  if (!match) return 0;
  const n = parseInt(match[1]!, 16);
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** VS Code Dark+ or Light+, tinted to the current ASTER skin. Returns the
 * theme name to pass to the editor. */
export function applySkinTheme(m: typeof monaco): "aster-dark" | "aster-light" {
  const background = cssVar("--color-app", "#070707");
  const dark = luminance(background) < 0.35;
  const name = dark ? "aster-dark" : "aster-light";
  const hex = (value: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(value) ? value : fallback);
  m.editor.defineTheme(name, {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": hex(cssVar("--color-card", dark ? "#1e1e1e" : "#ffffff"), dark ? "#1e1e1e" : "#ffffff"),
      "editorGutter.background": hex(cssVar("--color-card", dark ? "#1e1e1e" : "#ffffff"), dark ? "#1e1e1e" : "#ffffff"),
      "editor.lineHighlightBackground": dark ? "#ffffff0a" : "#0000000a",
      "editorCursor.foreground": hex(cssVar("--color-accent", "#1084fe"), "#1084fe"),
      "focusBorder": hex(cssVar("--color-accent", "#1084fe"), "#1084fe"),
    },
  });
  return name;
}
