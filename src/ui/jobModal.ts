// The window on a background job: what it received, and what can be done with it.
import { type EventRef, Modal } from "obsidian";
import type { JobRecord } from "../core/jobs";
import type ArtifactsPlugin from "../main";
import { ProgressBox } from "./progress";

export class JobModal extends Modal {
  private progress!: ProgressBox;
  private stepsEl!: HTMLElement;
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
    this.stepsEl = this.contentEl.createDiv("artifacts-job-steps");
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
    const { status } = job.record;
    const running = status === "running";
    // a finished reply is drawn once, so reading its output isn't interrupted
    if (running || status !== this.shownStatus) this.progress.follow(job);
    this.updateSteps(job.record);
    if (status === this.shownStatus) return;
    this.shownStatus = status;

    this.footer.empty();
    this.footer.createDiv("artifacts-spacer");
    const button = (text: string, onClick: () => void) => {
      const b = this.footer.createEl("button", { text });
      b.addEventListener("click", onClick);
      return b;
    };
    if (running) {
      // a stopped pipeline can be retried from the step it was at
      if (job.record.pipeline) button("Stop", () => this.plugin.jobs.stop(this.jobId));
      button("Cancel", () => void this.plugin.jobs.drop(this.jobId)).addClass("mod-warning");
    } else {
      button("Retry", () => void this.plugin.jobs.retry(this.jobId));
      button("Dismiss", () => void this.plugin.jobs.drop(this.jobId));
    }
    button("Close", () => this.close());
  }

  /** The pipeline steps with their status, when the job has one. */
  private updateSteps(record: JobRecord) {
    this.stepsEl.empty();
    const pipeline = record.pipeline;
    if (!pipeline) return;
    const { steps, current } = pipeline;
    for (const [i, step] of steps.entries()) {
      const row = this.stepsEl.createDiv("artifacts-job-step");
      let label: string;
      if (i < current) label = "done";
      else if (i > current) label = "pending";
      else if (record.status === "running") label = "running";
      else if (record.status === "failed") label = "failed";
      else label = "pending";
      row.createSpan({ text: `${i + 1}. ${step.name}` });
      row.createSpan({ cls: `artifacts-step-${label}`, text: label });
    }
  }

  onClose() {
    if (this.ref) this.plugin.jobs.offref(this.ref);
    window.clearInterval(this.timer);
    this.plugin.jobWindows.delete(this.title);
    this.contentEl.empty();
  }
}
