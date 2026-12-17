// The bubbles of an artifact's chat.
import { type App, type Component, MarkdownRenderer, setIcon } from "obsidian";
import type { Attachment, Turn } from "../core/chat";
import { splitReply } from "../core/edits";
import type { Job } from "../jobs";

export interface TurnAction {
  label: string;
  /** Shown instead of the label. */
  icon?: string;
  onClick: () => void;
}

const TAIL = 6000;
let thinkingOpen = false;

export function fileChip(parent: HTMLElement, file: Attachment): HTMLElement {
  return parent.createSpan({ cls: "artifacts-chip", text: `${file.name} · ${file.length.toLocaleString()} chars` });
}

function renderActions(bubble: HTMLElement, actions: TurnAction[]) {
  if (!actions.length) return;
  const row = bubble.createDiv("artifacts-footer");
  row.createDiv("artifacts-spacer");
  for (const { label, icon, onClick } of actions) {
    const b = row.createEl("button", icon ? { cls: "clickable-icon", attr: { "aria-label": label } } : { text: label });
    if (icon) setIcon(b, icon);
    b.addEventListener("click", onClick);
  }
}

/** A message that got no reply, and why. */
export function renderFailure(el: HTMLElement, error: string, actions: TurnAction[], more?: (bubble: HTMLElement) => void) {
  const bubble = el.createDiv("artifacts-message artifacts-bubble");
  bubble.createDiv({ cls: "artifacts-error", text: error });
  more?.(bubble);
  renderActions(bubble, actions);
}

export function renderTurn(el: HTMLElement, turn: Turn, app: App, sourcePath: string, component: Component, actions: TurnAction[] = []) {
  if (turn.error) {
    const partial = turn.partial;
    renderFailure(el, turn.error, actions, partial ? (bubble) => {
      const details = bubble.createEl("details");
      details.createEl("summary", { text: `Partial reply · ${partial.length.toLocaleString("en-US")} chars` });
      void MarkdownRenderer.render(app, partial, details.createDiv("artifacts-bubble-prose"), sourcePath, component);
    } : undefined);
    return;
  }
  const bubble = el.createDiv("artifacts-message artifacts-bubble");
  if (turn.role === "user") {
    bubble.addClass("is-user");
    if (turn.text) bubble.createDiv({ cls: "artifacts-message-text", text: turn.text });
    if (turn.files?.length) {
      const chips = bubble.createDiv("artifacts-chips");
      for (const file of turn.files) fileChip(chips, file);
    }
  } else {
    if (turn.text) void MarkdownRenderer.render(app, turn.text, bubble.createDiv("artifacts-bubble-prose"), sourcePath, component);
    let change = turn.wholePage ? "whole page" : turn.edits ? `${turn.edits} ${turn.edits === 1 ? "edit" : "edits"}` : "no change";
    if (turn.step) change += ` → step ${turn.step}`;
    const details = [turn.model, turn.effort ? `reasoning ${turn.effort}` : "", turn.seconds === undefined ? "" : `${turn.seconds} s`, change].filter(Boolean);
    bubble.createDiv({ cls: "artifacts-message-meta", text: details.join(" · ") });
  }
  renderActions(bubble, actions);
}

/** The reply as it arrives: its text, and a chip for each edit block. */
export function renderLive(bubble: HTMLElement, { content, reasoning, startedAt, note }: Job) {
  bubble.empty();
  if (!content && reasoning) {
    const details = bubble.createEl("details");
    details.open = thinkingOpen;
    details.addEventListener("toggle", () => (thinkingOpen = details.open));
    details.createEl("summary", { text: `Thinking · ${reasoning.length.toLocaleString()} chars` });
    details.createEl("pre", { cls: "artifacts-output artifacts-reasoning", text: reasoning.slice(-TAIL) });
  }
  for (const part of splitReply(content)) {
    if (part.kind === "text") bubble.createDiv({ cls: "artifacts-message-text", text: part.text.slice(-TAIL) });
    else bubble.createDiv().createSpan({ cls: "artifacts-chip", text: part.done ? "✎ edit" : "✎ editing…" });
  }
  const details = [`${Math.round((Date.now() - startedAt) / 1000)} s`, note].filter(Boolean);
  bubble.createDiv({ cls: "artifacts-message-meta", text: details.join(" · ") });
}
