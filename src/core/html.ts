// Getting the HTML document out of a model's reply.
import { type PageState, STATE_MESSAGE } from "./pageState";

export interface Extracted {
  html: string | null;
  /** Why no complete document was found. */
  problem: string;
}

const FENCE = /```(?:html|htm)?[^\n]*\n([\s\S]*?)\n?```/gi;
const DOCUMENT = /<!doctype html|<html[\s>]/i;

const longest = (texts: string[]) => texts.reduce((a, b) => (b.length > a.length ? b : a)).trim();

/** The whole documents in the reply. A page's own script may contain ``` or "</html>", so a document ends at the </html> before a closing fence, else at the last one. */
function documents(reply: string): string[] {
  const found: string[] = [];
  let rest = reply;
  for (let start = rest.search(DOCUMENT); start >= 0; start = rest.search(DOCUMENT)) {
    rest = rest.slice(start);
    const fenced = /<\/html>\s*\n[ \t]*```[ \t]*(?:\r?\n|$)/i.exec(rest);
    const end = fenced ? fenced.index : rest.toLowerCase().lastIndexOf("</html>");
    if (end < 0) break;
    found.push(rest.slice(0, end + "</html>".length));
    rest = rest.slice(end + "</html>".length);
  }
  return found;
}

export function extractHtml(reply: string): Extracted {
  const whole = documents(reply);
  if (whole.length) return { html: longest(whole), problem: "" };
  if (DOCUMENT.test(reply)) return { html: null, problem: "the reply ends before </html>" };

  const fenced = [...reply.matchAll(FENCE)].map((m) => m[1]).filter((x) => /<[a-z!]/i.test(x));
  if (fenced.length) return { html: longest(fenced), problem: "" };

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

/** A frame says how far it is scrolled, from 0 to 1, and scrolls there when sent the same message. */
export const SCROLL_MESSAGE = "artifacts-scroll";

// The view can't reach into the sandboxed frame, so the page reports its scrolling and takes
// orders. A page that doesn't scroll as a whole is followed by its one large scrolling part.
const SCROLL_SCRIPT = `<script>
(() => {
  let part, sent = -1;
  const room = (el) => el.scrollHeight - el.clientHeight;
  const scroller = () => {
    const root = document.scrollingElement ?? document.documentElement;
    if (room(root) > 1) return root;
    if (part?.isConnected && room(part) > 1) return part;
    part = [...document.body.querySelectorAll("*")].find((el) => room(el) > 1 && el.clientHeight > innerHeight / 2 && /auto|scroll/.test(getComputedStyle(el).overflowY));
    return part ?? root;
  };
  addEventListener("scroll", (event) => {
    const el = scroller();
    if (event.target !== el && event.target !== document) return;
    // the echo of a scroll asked for by the view
    if (room(el) <= 1 || Math.abs(el.scrollTop - sent) < 2) return;
    sent = -1;
    parent.postMessage({ type: "${SCROLL_MESSAGE}", at: el.scrollTop / room(el) }, "*");
  }, { capture: true, passive: true });
  addEventListener("message", (event) => {
    if (event.source !== parent || event.data?.type !== "${SCROLL_MESSAGE}") return;
    const el = scroller();
    sent = event.data.at * room(el);
    el.scrollTo({ top: sent, behavior: "instant" });
  });
})();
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
  return `${page}\n${LINK_SCRIPT}\n${ZOOM_SCRIPT}\n${SCROLL_SCRIPT}`;
}
