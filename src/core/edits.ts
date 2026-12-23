// The search/replace blocks a chat reply changes the page with.
import { extractHtml } from "./html";

/** How a model is told to change a page. */
export const EDIT_FORMAT = `- To change it, reply with edit blocks, as many as needed, each:
\<<<<<<< SEARCH
exact lines copied from the current page
\=======
the lines that replace them
\>>>>>>> REPLACE
- SEARCH must match the page exactly and only once: copy a few unique lines, not large parts.
- Only when most of the page changes, reply instead with the whole page, from <!DOCTYPE html> to </html>, in one \`\`\`html code block.`;

export interface Edit {
  search: string;
  replace: string;
}

export interface ParsedReply {
  /** The reply without edit blocks or the page's code block. */
  prose: string;
  edits: Edit[];
  /** A whole page, when the reply has one and no edit blocks. */
  page: string | null;
}

export interface EditFailure {
  index: number;
  reason: "not found" | "found more than once";
}

export type ReplyPart = { kind: "text"; text: string } | { kind: "edit"; done: boolean };

type Piece = { kind: "text"; text: string } | ({ kind: "edit"; done: boolean } & Edit);

const SEARCH = /^<{5,9} SEARCH\s*$/;
const SPLIT = /^={5,9}\s*$/;
const REPLACE = /^>{5,9} REPLACE\s*$/;
const FENCE_OPEN = /^\s*`{3,}[^`]*$/;
const FENCE_CLOSE = /^\s*`{3,}\s*$/;

/** The reply as text and edit blocks, without the code fences around the blocks. */
function scan(reply: string): Piece[] {
  const pieces: Piece[] = [];
  let text: string[] = [];
  let block: { search: string[]; replace: string[] | null } | null = null;
  let fenced = false;

  const flush = () => {
    const joined = text.join("\n").trim();
    if (joined) pieces.push({ kind: "text", text: joined });
    text = [];
  };
  const close = (done: boolean) => {
    pieces.push({ kind: "edit", done, search: block!.search.join("\n"), replace: block!.replace?.join("\n") ?? "" });
    block = null;
  };

  for (const line of reply.split("\n")) {
    if (block) {
      if (block.replace === null) {
        if (SPLIT.test(line)) block.replace = [];
        else block.search.push(line);
      } else if (REPLACE.test(line)) close(true);
      else block.replace.push(line);
    } else if (SEARCH.test(line)) {
      let last = text.length - 1;
      while (last >= 0 && !text[last].trim()) last--;
      if (last >= 0 && !fenced && FENCE_OPEN.test(text[last])) {
        text = text.slice(0, last);
        fenced = true;
      }
      flush();
      block = { search: [], replace: null };
    } else if (fenced && FENCE_CLOSE.test(line)) {
      fenced = false;
    } else text.push(line);
  }
  if (block) close(false);
  flush();
  return pieces;
}

export function parseReply(reply: string): ParsedReply {
  const pieces = scan(reply);
  let prose = pieces.flatMap((p) => (p.kind === "text" ? [p.text] : [])).join("\n\n");
  // an unclosed block gets an empty search, which never applies
  const edits = pieces.flatMap((p) => (p.kind === "edit" ? [p.done ? { search: p.search, replace: p.replace } : { search: "", replace: "" }] : []));
  let page: string | null = null;
  if (!edits.length) {
    const { html } = extractHtml(reply);
    if (html && /<html|<!doctype/i.test(html)) {
      page = html;
      const at = reply.indexOf(html);
      const before = reply.slice(0, at).replace(/```[^\n]*\s*$/, "");
      const after = reply.slice(at + html.length).replace(/^\s*```/, "");
      prose = (before + after).trim();
    }
  }
  return { prose, edits, page };
}

/** Puts the block's replacement in place of the one occurrence of its search. */
function applyEdit(page: string, { search, replace }: Edit): { page: string } | Pick<EditFailure, "reason"> {
  if (!search.trim()) return { reason: "not found" };
  const at = page.indexOf(search);
  if (at >= 0) {
    if (page.indexOf(search, at + 1) >= 0) return { reason: "found more than once" };
    return { page: page.slice(0, at) + replace + page.slice(at + search.length) };
  }
  // line by line, ignoring indentation and trailing spaces
  const lines = page.split("\n");
  const wanted = search.split("\n").map((l) => l.trim());
  const found = lines.flatMap((_, i) => (wanted.every((l, j) => lines[i + j]?.trim() === l) ? [i] : []));
  if (found.length !== 1) return { reason: found.length ? "found more than once" : "not found" };
  lines.splice(found[0], wanted.length, ...(replace ? replace.split("\n") : []));
  return { page: lines.join("\n") };
}

/** All or nothing: the new page when every block applies, else the failures. */
export function applyEdits(page: string, edits: Edit[]): { page: string } | { failures: EditFailure[] } {
  const failures: EditFailure[] = [];
  edits.forEach((edit, index) => {
    const result = applyEdit(page, edit);
    if ("reason" in result) failures.push({ index, reason: result.reason });
    else page = result.page;
  });
  return failures.length ? { failures } : { page };
}

/** The page after a reply: with its edits, or its whole page; `retry` asks once for the whole page when an edit doesn't fit. Null when the reply changes nothing. */
export async function changedPage(page: string, reply: ParsedReply, retry: (request: string) => Promise<ParsedReply>): Promise<{ page: string | null; edits?: number }> {
  if (!reply.edits.length) return { page: reply.page };
  const applied = applyEdits(page, reply.edits);
  if ("page" in applied) return { page: applied.page, edits: reply.edits.length };
  const failed = applied.failures.map((f) => `#${f.index + 1} (${f.reason})`).join(", ");
  const whole = await retry(`These edit blocks didn't apply: ${failed}. Reply with the whole updated page in one \`\`\`html code block.`);
  if (!whole.page) throw new Error("No page in the reply");
  return { page: whole.page };
}

/** For showing a reply while it streams: text pieces and edit-block chips. */
export function splitReply(reply: string): ReplyPart[] {
  return scan(reply).map((p) => (p.kind === "text" ? p : { kind: "edit", done: p.done }));
}
