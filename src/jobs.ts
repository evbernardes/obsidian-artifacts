// Requests that run in the background, each with a record on disk so a restart doesn't lose it.
import { type EventRef, Events, normalizePath } from "obsidian";
import { AbortedError } from "./core/connection";
import { type JobKind, type JobRecord, markInterrupted, newJobId } from "./core/jobs";
import type ArtifactsPlugin from "./main";
import { preflight, type Ready } from "./ui/preflight";
import { errorMessage, type HtmlReply, requestHtml } from "./ui/progress";

export interface Job {
  record: JobRecord;
  /** Set while the request runs. */
  controller: AbortController | null;
  content: string;
  reasoning: string;
  startedAt: number;
}

interface JobHandler {
  /** Saves what the reply brought. */
  finish(plugin: ArtifactsPlugin, job: Job, ready: Ready, reply: HtmlReply): Promise<void>;
}

const HANDLERS: Record<JobKind, JobHandler> = {
  generate: {
    async finish(plugin, { record }, ready, reply) {
      const note = await plugin.store.createArtifact({
        ...record.create!,
        html: reply.html,
        connection: ready.connection.name,
        model: ready.connection.model,
        seconds: reply.result.seconds,
      });
      plugin.jobReady(record.title, note.path);
    },
  },
  update: {
    async finish(plugin, { record }, ready, reply) {
      const meta = plugin.store.getArtifact(record.target!);
      if (!meta) throw new Error("the artifact was deleted");
      const version = await plugin.store.addVersion(meta, reply.html, {
        request: record.request!,
        base: record.base,
        connection: ready.connection.name,
        model: ready.connection.model,
        seconds: reply.result.seconds,
      });
      plugin.versionAdded(meta.path, version.version);
    },
  },
};

const DEVICE_KEY = "artifacts-device";

/** Triggers "change" with the job that moved on, or null when one is gone. */
export class JobManager extends Events {
  readonly jobs = new Map<string, Job>();
  private device: string;
  private folder: string;
  private queue: Promise<void> = Promise.resolve();
  private unloaded = false;

  constructor(private plugin: ArtifactsPlugin) {
    super();
    this.folder = normalizePath(`${plugin.manifest.dir}/jobs`);
    const stored: unknown = plugin.app.loadLocalStorage(DEVICE_KEY);
    this.device = typeof stored === "string" && stored ? stored : newJobId();
    plugin.app.saveLocalStorage(DEVICE_KEY, this.device);
  }

  on(name: "change", callback: (job: Job | null) => unknown): EventRef {
    return super.on(name, callback as (...data: unknown[]) => unknown);
  }

  /** Reads this device's records; what was still running is now interrupted. */
  async load(): Promise<void> {
    const { adapter } = this.plugin.app.vault;
    if (!(await adapter.exists(this.folder))) return;
    const records: JobRecord[] = [];
    for (const path of (await adapter.list(this.folder)).files) {
      if (!path.endsWith(".json")) continue;
      try {
        const record = JSON.parse(await adapter.read(path)) as JobRecord;
        if (!record.id || !record.title || !Array.isArray(record.messages)) throw new Error("not a job record");
        if (record.device === this.device && !this.jobs.has(record.id)) records.push(record);
      } catch (error) {
        this.plugin.notify(`Skipped the job record ${path}: ${errorMessage(error)}`);
      }
    }
    markInterrupted(records, this.device).forEach((record, i) => {
      this.jobs.set(record.id, { record, controller: null, content: record.content ?? "", reasoning: "", startedAt: 0 });
      if (record !== records[i]) void this.save(record);
    });
    if (records.length) this.trigger("change", null);
  }

  async start(fields: Omit<JobRecord, "id" | "device" | "status" | "started">, ready: Ready): Promise<Job> {
    // a new request on an artifact replaces its failed or interrupted one
    for (const old of [...this.jobs.values()]) {
      if (fields.target && old.record.target === fields.target && !old.controller) await this.dismiss(old.record.id);
    }
    const record: JobRecord = { ...fields, id: newJobId(), device: this.device, status: "running", started: new Date().toISOString() };
    const job: Job = { record, controller: new AbortController(), content: "", reasoning: "", startedAt: Date.now() };
    this.jobs.set(record.id, job);
    this.trigger("change", job);
    void this.run(job, ready);
    return job;
  }

  async cancel(id: string): Promise<void> {
    this.jobs.get(id)?.controller?.abort();
    await this.dismiss(id);
  }

  /** Sends a failed or interrupted job's request again. */
  async retry(id: string): Promise<void> {
    const job = this.jobs.get(id);
    if (!job || job.controller) return;
    const ready = await preflight(this.plugin, job.record.connectionId);
    // dismissed or retried while the connection was checked
    if (!ready || this.jobs.get(id) !== job || job.controller) return;
    const { record } = job;
    record.status = "running";
    record.connectionId = ready.connection.id;
    record.started = new Date().toISOString();
    delete record.error;
    delete record.content;
    Object.assign(job, { controller: new AbortController(), content: "", reasoning: "", startedAt: Date.now() });
    this.trigger("change", job);
    void this.run(job, ready);
  }

  async dismiss(id: string): Promise<void> {
    if (!this.jobs.delete(id)) return;
    this.trigger("change", null);
    await this.remove(id);
  }

  byTarget(path: string): Job | undefined {
    return [...this.jobs.values()].reverse().find((j) => j.record.target === path);
  }

  /** Stops and removes the jobs working on an artifact, as when it is deleted. */
  async cancelTarget(path: string): Promise<void> {
    for (const job of [...this.jobs.values()]) if (job.record.target === path) await this.cancel(job.record.id);
  }

  renamed(oldPath: string, newPath: string) {
    for (const { record } of this.jobs.values()) {
      if (record.target !== oldPath) continue;
      record.target = newPath;
      void this.save(record);
    }
  }

  /** On unload: the records stay "running", so they load as interrupted. */
  abortAll() {
    this.unloaded = true;
    for (const job of this.jobs.values()) job.controller?.abort();
  }

  private async run(job: Job, ready: Ready): Promise<void> {
    const { record } = job;
    const controller = job.controller!;
    // false once cancelled or unloaded: what comes back then is dropped
    const wanted = () => !this.unloaded && !controller.signal.aborted && this.jobs.get(record.id) === job;
    await this.save(record);
    if (!wanted()) return;
    try {
      let shown = 0;
      const reply = await requestHtml(this.plugin, ready, record.messages, controller.signal, (content, reasoning) => {
        job.content = content;
        job.reasoning = reasoning;
        if (Date.now() - shown < 1000) return;
        shown = Date.now();
        this.trigger("change", job);
      });
      if (!wanted()) return;
      await HANDLERS[record.kind].finish(this.plugin, job, ready, reply);
      await this.dismiss(record.id);
    } catch (error) {
      if (this.unloaded || this.jobs.get(record.id) !== job) return;
      job.controller = null;
      record.status = "failed";
      record.error = error instanceof AbortedError ? "Stopped" : errorMessage(error);
      record.content = job.content;
      this.trigger("change", job);
      await this.save(record);
    }
  }

  /** Writes and removals in the order asked, so a late write can't bring a record back. */
  private io(what: string, task: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(task).catch((error) => this.plugin.notify(`${what} failed: ${errorMessage(error)}`));
    return this.queue;
  }

  private path(id: string): string {
    return `${this.folder}/${id}.json`;
  }

  private save(record: JobRecord): Promise<void> {
    const text = JSON.stringify(record, null, 1);
    return this.io(`Saving the job "${record.title}"`, async () => {
      const { adapter } = this.plugin.app.vault;
      if (!(await adapter.exists(this.folder))) await adapter.mkdir(this.folder);
      await adapter.write(this.path(record.id), text);
    });
  }

  private remove(id: string): Promise<void> {
    return this.io("Removing a job record", async () => {
      const { adapter } = this.plugin.app.vault;
      if (await adapter.exists(this.path(id))) await adapter.remove(this.path(id));
    });
  }
}
