// A running request: elapsed time, size received, and the reply as it arrives.
import { chat, type ChatMessage, type ChatResult } from "../core/connection";
import { extractHtml } from "../core/html";
import type { Job } from "../jobs";
import type ArtifactsPlugin from "../main";
import type { Ready } from "./preflight";

export interface HtmlReply {
  result: ChatResult;
  html: string;
}

const TAIL = 6000;

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

/** Sends the messages and returns the HTML of the reply; throws when there is none. */
export async function requestHtml(
  plugin: ArtifactsPlugin,
  ready: Ready,
  messages: ChatMessage[],
  signal: AbortSignal,
  onProgress: (content: string, reasoning: string) => void,
): Promise<HtmlReply> {
  const result = await chat(ready.connection, ready.apiKey, messages, plugin.http(), { signal, onProgress });
  onProgress(result.content, result.reasoning);
  const { html, problem } = extractHtml(result.content);
  if (!html) {
    const cut = result.finishReason === "length" ? " (stopped at the token limit)" : "";
    throw new Error(`No page in the reply: ${problem}${cut}. The reply is under Output.`);
  }
  return { result, html };
}

export class ProgressBox {
  readonly el: HTMLElement;
  private status: HTMLElement;
  private output: HTMLPreElement;
  private reasoningEl: HTMLSpanElement;
  private contentEl: HTMLSpanElement;
  private errorEl: HTMLElement;
  /** Whether the output was open: kept across runs. */
  static showOutput = false;

  constructor(parent: HTMLElement) {
    this.el = parent.createDiv("artifacts-progress");
    const head = this.el.createDiv("artifacts-progress-head");
    this.status = head.createSpan("artifacts-progress-status");
    const details = this.el.createEl("details");
    details.open = ProgressBox.showOutput;
    details.addEventListener("toggle", () => (ProgressBox.showOutput = details.open));
    details.createEl("summary", { text: "Output" });
    this.output = details.createEl("pre", { cls: "artifacts-output" });
    this.reasoningEl = this.output.createSpan("artifacts-reasoning");
    this.contentEl = this.output.createSpan();
    this.errorEl = this.el.createDiv("artifacts-error");
    this.errorEl.hide();
  }

  show(content: string, reasoning: string, seconds?: number) {
    const parts = seconds === undefined ? [] : [`${Math.round(seconds)} s`];
    if (reasoning) parts.push(`thinking ${reasoning.length.toLocaleString()} chars`);
    parts.push(`${content.length.toLocaleString()} chars`);
    this.status.setText(parts.join(" · "));
    this.reasoningEl.setText(content ? "" : reasoning.slice(-TAIL));
    this.contentEl.setText(content.slice(-TAIL));
    this.output.scrollTop = this.output.scrollHeight;
  }

  fail(message: string) {
    this.errorEl.setText(message);
    this.errorEl.show();
  }

  /** A job's reply so far, or why it ended. */
  follow({ record, content, reasoning, startedAt }: Job) {
    if (record.status === "running") {
      this.show(content, reasoning, (Date.now() - startedAt) / 1000);
      this.errorEl.hide();
    } else {
      this.show(content, reasoning);
      this.fail(record.status === "failed" ? (record.error ?? "Failed") : "Interrupted");
    }
  }
}
