// Live preview: the dev-server addresses a terminal prints, and what the
// preview pane shows of them. Only addresses on this computer qualify; the
// desktop checks them again before it loads anything (electron/ide-preview.cjs).
import { plainTerminalText } from "../../../shared/ide/editor-context";

const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{1,5}(?:[/?#][^\s"'<>`]*)?/gi;
/** Punctuation a sentence puts after an address, not part of it. */
const TRAILING = /[.,;:!?)\]}]+$/;
/** A line longer than this without a newline is checked as it stands. */
const MAX_PENDING = 4096;

/** The address to load, or null. "Listening on 0.0.0.0" means every local
 * interface, so the preview asks loopback instead. */
export function normalizeLocalUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.replace(TRAILING, ""));
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  const port = Number(url.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1";
  else if (url.hostname === "[::]") url.hostname = "[::1]";
  else if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())) return null;
  return url.toString();
}

/** Every local address in some terminal output, in order, once each. */
export function localServerUrls(text: string): string[] {
  const found = new Set<string>();
  for (const match of plainTerminalText(text).matchAll(LOCAL_URL)) {
    const url = normalizeLocalUrl(match[0]);
    if (url) found.add(url);
  }
  return [...found];
}

/** Follows one terminal's output, chunk by chunk. Only whole lines are read,
 * so an address (or a colour code inside it) split across chunks still
 * counts. Returns the newest address a chunk completed, or null. */
export function createLocalUrlWatcher(): { push(chunk: string): string | null } {
  let pending = "";
  return {
    push(chunk) {
      pending += chunk;
      const end = Math.max(pending.lastIndexOf("\n"), pending.lastIndexOf("\r"));
      let complete = "";
      if (end >= 0) {
        complete = pending.slice(0, end + 1);
        pending = pending.slice(end + 1);
      } else if (pending.length > MAX_PENDING) {
        complete = pending;
        pending = "";
      }
      return complete ? localServerUrls(complete).at(-1) ?? null : null;
    },
  };
}

/** "localhost:5173/docs": what the pane's address field shows. The query
 * stays out of sight; dev tools put tokens there. */
export function previewLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url;
  }
}
