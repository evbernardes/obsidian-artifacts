// The draft a chat about an artifact works on, and the messages it sends.
import type { CustomMessage } from "../settings";
import type { ChatMessage } from "./connection";

export interface Attachment {
  name: string;
  length: number;
  text: string;
}

export interface Turn {
  role: "user" | "assistant";
  /** user: the message; assistant: the reply's prose. */
  text: string;
  files?: Attachment[];
  /** user: the custom message the text was inserted from. */
  snippet?: string;
  /** assistant: the draft step this reply made, 1-based. */
  step?: number;
  /** Edit blocks applied. */
  edits?: number;
  wholePage?: boolean;
  error?: string;
  /** assistant, with error: what arrived before the reply failed. */
  partial?: string;
  connection?: string;
  model?: string;
  /** assistant: the reasoning effort sent, when one was. */
  effort?: string;
  seconds?: number;
  created: string;
}

export interface Draft {
  /** The version the draft started from. */
  base: number;
  turns: Turn[];
  steps: number;
}

function content(turn: Turn): string {
  if (turn.role === "assistant") return turn.step ? `${turn.text}\n\n[changed the page: step ${turn.step}]` : turn.text;
  const files = (turn.files ?? []).map((f) => `\n\nFile ${f.name}:\n\`\`\`\n${f.text}\n\`\`\``);
  return turn.text + files.join("");
}

/** The conversation as sent: the current page goes with the last message only. */
export function buildChatMessages(system: string, turns: Turn[], page: string, label: string): ChatMessage[] {
  const messages: ChatMessage[] = turns.filter((t) => !t.error).map((t) => ({ role: t.role, content: content(t) }));
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== "user") continue;
    messages[i].content = `Current page (${label}):\n\n\`\`\`html\n${page}\n\`\`\`\n\n${messages[i].content}`;
    break;
  }
  return [{ role: "system", content: system }, ...messages];
}

/** What a committed version keeps: turns without file texts or steps. */
export function chatLog(draft: Draft): Turn[] {
  return draft.turns.map(({ step: _, partial: __, files, ...turn }) => (files ? { ...turn, files: files.map((f) => ({ ...f, text: "" })) } : turn));
}

/** The request that condenses a conversation into one reusable custom message; the page itself is not sent. */
export function buildSummaryMessages(turns: Turn[], customMessages: CustomMessage[], label: string): ChatMessage[] {
  const messages: ChatMessage[] = [
    {
      role: "system",
      content: `You condense a conversation about changing one single-file HTML page (${label}) into a single reusable chat message. Reply with only that message: one instruction that reproduces what the conversation asked for and changed, keeping its explicit details. No preamble, no commentary.`,
    },
  ];
  const used = new Set<string>();
  for (const t of turns.filter((t) => !t.error)) {
    messages.push({ role: t.role, content: content(t) + (t.snippet ? `\n\n[Sent as the custom message "${t.snippet}"]` : "") });
    if (t.snippet) used.add(t.snippet);
  }
  const texts = [...used].map((name) => customMessages.find((m) => m.name === name)).filter((m): m is CustomMessage => !!m);
  if (texts.length) {
    messages.push({ role: "user", content: `The custom messages used above, in full:\n\n${texts.map((m) => `${m.name}:\n${m.text}`).join("\n\n")}` });
  }
  return messages;
}

/** draft.json's text → the draft; throws on a bad shape. */
export function parseDraft(text: string): Draft {
  const draft = JSON.parse(text) as Draft;
  const turns = Array.isArray(draft?.turns) && draft.turns.every((t) => (t?.role === "user" || t?.role === "assistant") && typeof t.text === "string");
  if (!turns || !Number.isInteger(draft.base) || !Number.isInteger(draft.steps)) throw new Error("not a chat draft");
  return draft;
}
