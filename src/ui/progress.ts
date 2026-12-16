// A running request: elapsed time, size received, and the reply as it arrives.
import { AbortedError, chat, type ChatMessage, type ChatResult } from "../core/connection";
import { extractHtml } from "../core/html";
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

export class ProgressBox {
  readonly el: HTMLElement;
  private status: HTMLElement;
  private output: HTMLPreElement;
  private reasoningEl: HTMLSpanElement;
  private contentEl: HTMLSpanElement;
  private errorEl: HTMLElement;
  private controller: AbortController | null = null;
  private timer = 0;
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

  get running(): boolean {
    return this.controller !== null;
  }

  stop() {
    this.controller?.abort();
  }

  private show(content: string, reasoning: string, seconds: number) {
    const parts = [`${Math.round(seconds)} s`];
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

  /** Sends the messages and returns the HTML of the reply, or null after showing why not. */
  async run(plugin: ArtifactsPlugin, ready: Ready, messages: ChatMessage[], label: string): Promise<HtmlReply | null> {
    this.errorEl.hide();
    this.controller = new AbortController();
    const started = Date.now();
    let content = "";
    let reasoning = "";
    this.status.setText(`${label} with ${ready.connection.name} (${ready.connection.model})…`);
    this.timer = window.setInterval(() => this.show(content, reasoning, (Date.now() - started) / 1000), 1000);
    try {
      const result = await chat(ready.connection, ready.apiKey, messages, plugin.http(), {
        signal: this.controller.signal,
        onProgress: (c, r) => {
          content = c;
          reasoning = r;
        },
      });
      this.show(result.content, result.reasoning, result.seconds);
      const { html, problem } = extractHtml(result.content);
      if (!html) {
        const cut = result.finishReason === "length" ? " (stopped at the token limit)" : "";
        this.fail(`No page in the reply: ${problem}${cut}. The reply is under Output.`);
        return null;
      }
      return { result, html };
    } catch (error) {
      this.show(content, reasoning, (Date.now() - started) / 1000);
      this.fail(error instanceof AbortedError ? "Stopped" : errorMessage(error));
      return null;
    } finally {
      window.clearInterval(this.timer);
      this.controller = null;
    }
  }
}
