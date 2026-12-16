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
