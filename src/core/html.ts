// Getting the HTML document out of a model's reply.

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

/** The page as the frame shows it, with its links made to work there. */
export function frameHtml(html: string): string {
  return `${html}\n${LINK_SCRIPT}`;
}
