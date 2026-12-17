// The window on a background job: what it received, and what can be done with it.
import { type EventRef, Modal } from "obsidian";
import type ArtifactsPlugin from "../main";
import { ProgressBox } from "./progress";

export class JobModal extends Modal {
  private progress!: ProgressBox;
  private footer!: HTMLElement;
  private shownStatus = "";
  private ref: EventRef | null = null;
  private timer = 0;
  private title = "";

  constructor(private plugin: ArtifactsPlugin, private jobId: string) {
    super(plugin.app);
  }

  onOpen() {
    this.modalEl.addClass("artifacts-modal");
    this.title = this.plugin.jobs.jobs.get(this.jobId)?.record.title ?? "";
    this.setTitle(this.title);
    this.plugin.jobWindows.add(this.title);
    this.progress = new ProgressBox(this.contentEl);
    this.footer = this.contentEl.createDiv("artifacts-footer");
    this.ref = this.plugin.jobs.on("change", () => this.update());
    this.timer = window.setInterval(() => this.update(), 1000);
    this.update();
  }

  private update() {
    const job = this.plugin.jobs.jobs.get(this.jobId);
    if (!job) {
      this.close();
      return;
    }
    const { status, error } = job.record;
    const running = status === "running";
    if (running) this.progress.show(job.content, job.reasoning, (Date.now() - job.startedAt) / 1000);
    if (status === this.shownStatus) return;
    this.shownStatus = status;

    if (!running) this.progress.show(job.content, job.reasoning);
    this.progress.error(running ? "" : status === "failed" ? (error ?? "Failed") : "Interrupted");

    this.footer.empty();
    this.footer.createDiv("artifacts-spacer");
    const button = (text: string, onClick: () => void) => {
      const b = this.footer.createEl("button", { text });
      b.addEventListener("click", onClick);
      return b;
    };
    if (running) button("Cancel", () => void this.plugin.jobs.cancel(this.jobId)).addClass("mod-warning");
    else {
      button("Retry", () => void this.plugin.jobs.retry(this.jobId));
      button("Dismiss", () => void this.plugin.jobs.dismiss(this.jobId));
    }
    button("Close", () => this.close());
  }

  onClose() {
    if (this.ref) this.plugin.jobs.offref(this.ref);
    window.clearInterval(this.timer);
    this.plugin.jobWindows.delete(this.title);
    this.contentEl.empty();
  }
}
