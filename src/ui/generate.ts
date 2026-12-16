// The window shown while a new artifact is generated.
import { Modal } from "obsidian";
import type { ChatMessage } from "../core/connection";
import type ArtifactsPlugin from "../main";
import type { Ready } from "./preflight";
import { type HtmlReply, ProgressBox } from "./progress";

export class GenerateModal extends Modal {
  private progress!: ProgressBox;
  private button!: HTMLButtonElement;
  private closed = false;

  constructor(private plugin: ArtifactsPlugin, private ready: Ready, private messages: ChatMessage[], private name: string) {
    super(plugin.app);
  }

  /** Runs the request; the window stays open after a failure so the reply can be read. */
  async generate(): Promise<HtmlReply | null> {
    this.open();
    const reply = await this.progress.run(this.plugin, this.ready, this.messages, "Generating");
    if (reply) this.close();
    else if (this.closed) this.plugin.notify(`${this.name}: generation stopped because its window was closed`);
    else this.button.setText("Close");
    return reply;
  }

  onOpen() {
    this.modalEl.addClass("artifacts-modal");
    this.setTitle(this.name);
    this.progress = new ProgressBox(this.contentEl);
    const footer = this.contentEl.createDiv("artifacts-footer");
    footer.createDiv("artifacts-spacer");
    this.button = footer.createEl("button", { text: "Stop" });
    this.button.addEventListener("click", () => (this.progress.running ? this.progress.stop() : this.close()));
  }

  onClose() {
    this.closed = true;
    this.progress.stop();
    this.contentEl.empty();
  }
}
