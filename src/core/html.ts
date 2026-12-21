// Getting the HTML document out of a model's reply.
import { type PageState, STATE_MESSAGE } from "./pageState";

export interface Extracted {
  html: string | null;
  /** Why no complete document was found. */
  problem: string;
}

const FENCE = /```(?:html|htm)?[^\n]*\n([\s\S]*?)\n?```/gi;

export function extractHtml(reply: string): Extracted {
  const fenced = [...reply.matchAll(FENCE)].map((m) => m[1]).filter((x) => /<[a-z!]/i.test(x));
  if (fenced.length) {
    const html = fenced.reduce((a, b) => (b.length > a.length ? b : a)).trim();
    return { html, problem: "" };
  }

  const start = reply.search(/<!doctype html|<html[\s>]/i);
  if (start >= 0) {
    const rest = reply.slice(start);
    const end = rest.search(/<\/html>/i);
    if (end >= 0) return { html: rest.slice(0, end + "</html>".length).trim(), problem: "" };
    return { html: null, problem: "the reply ends before </html>" };
  }

  if (/```html/i.test(reply)) return { html: null, problem: "the reply's code block is not closed" };
  return { html: null, problem: "the reply has no HTML document" };
}

// In a srcdoc frame "#id" resolves against Obsidian's own address, so following it
// would blank the page; a web link without a target would load inside the frame.
const LINK_SCRIPT = `<script>
addEventListener("click", (event) => {
  const link = event.target.closest?.("a[href]");
  if (!link || event.defaultPrevented) return;
  const href = link.getAttribute("href");
  if (href.startsWith("#")) {
    event.preventDefault();
    if (location.hash !== href) location.hash = href;
    else document.getElementById(href.slice(1))?.scrollIntoView();
  } else if (/^(https?|mailto):/i.test(href)) link.target = "_blank";
});
</script>`;

/** The frame asks the view to zoom with this message. */
export const ZOOM_MESSAGE = "artifacts-zoom";

// A wheel over a frame belongs to the frame's document, not Obsidian's, so the page
// forwards ctrl/meta+wheel and the view scales the frame itself, without reloading it.
const ZOOM_SCRIPT = `<script>
addEventListener("wheel", (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
  parent.postMessage({ type: "${ZOOM_MESSAGE}", delta: event.deltaY * unit }, "*");
}, { passive: false });
</script>`;

// The sandboxed frame has no storage of its own: these stand in for it, and the view
// is sent what localStorage holds so it can keep it.
function storageScript(items: PageState): string {
  return `<script>
(() => {
  let timer, local;
  const send = () => {
    clearTimeout(timer);
    timer = setTimeout(() => parent.postMessage({ type: "${STATE_MESSAGE}", items: Object.fromEntries(local.map) }, "*"), 300);
  };
  class MemoryStorage {
    constructor(items, changed) { this.map = new Map(Object.entries(items)); this.changed = changed; }
    getItem(key) { return this.map.get(String(key)) ?? null; }
    setItem(key, value) { this.map.set(String(key), String(value)); this.changed?.(); }
    removeItem(key) { this.map.delete(String(key)); this.changed?.(); }
    clear() { this.map.clear(); this.changed?.(); }
    key(i) { return [...this.map.keys()][i] ?? null; }
    get length() { return this.map.size; }
  }
  local = new MemoryStorage(${JSON.stringify(items).replace(/</g, "\\u003c")}, send);
  const session = new MemoryStorage({});
  Object.defineProperty(window, "localStorage", { configurable: true, get: () => local });
  Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => session });
})();
</script>`;
}

/** Puts the script right after <head>, else after <html>, else at the start. */
export function injectFirst(html: string, script: string): string {
  const tag = /<head(\s[^>]*)?>/i.exec(html) ?? /<html(\s[^>]*)?>/i.exec(html);
  const at = tag ? tag.index + tag[0].length : 0;
  return html.slice(0, at) + script + html.slice(at);
}

/** The page as the frame shows it, with its links made to work there and, given `storage`, its storage filled. */
export function frameHtml(html: string, options: { storage?: PageState } = {}): string {
  const page = options.storage ? injectFirst(html, storageScript(options.storage)) : html;
  return `${page}\n${LINK_SCRIPT}\n${ZOOM_SCRIPT}`;
}
