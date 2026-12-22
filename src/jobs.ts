// Requests that run in the background, each with a record on disk so a restart doesn't lose it.
import { type EventRef, Events, normalizePath } from "obsidian";
import type { ArtifactMeta } from "./core/artifact";
import { buildChatMessages, type Draft, type Turn } from "./core/chat";
import { AbortedError, chat, type ChatMessage, type ChatResult, effortOf } from "./core/connection";
import { applyEdits, parseReply } from "./core/edits";
import { extractHtml } from "./core/html";
import { type JobKind, type JobRecord, markInterrupted, newJobId } from "./core/jobs";
import { buildStepMessages, pageProblem, stepFileText, type RunRecord } from "./core/pipeline";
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
  /** What the run is doing besides receiving its reply. */
  note?: string;
}

type Progress = (content: string, reasoning: string) => void;

interface JobHandler {
  /** Sends the request and saves what it brought; `check` throws once the job is no longer wanted. */
  run(plugin: ArtifactsPlugin, job: Job, ready: Ready, signal: AbortSignal, onProgress: Progress, check: () => void): Promise<void>;
  /** Before a retry: brings the record's request up to date. */
  prepare?(plugin: ArtifactsPlugin, record: JobRecord): Promise<void>;
  /** Saves why the run ended, besides the record. */
  fail?(plugin: ArtifactsPlugin, job: Job, ready: Ready, error: string): Promise<void>;
}

/** A run whose reply is a whole page. */
function pageRun(finish: (plugin: ArtifactsPlugin, job: Job, ready: Ready, reply: HtmlReply) => Promise<void>): JobHandler["run"] {
  return async (plugin, job, ready, signal, onProgress, check) => {
    const reply = await requestHtml(plugin, ready, job.record.messages, signal, onProgress);
    check();
    await finish(plugin, job, ready, reply);
  };
}

/** The draft's conversation as the next request sends it. */
export async function chatMessages(plugin: ArtifactsPlugin, meta: ArtifactMeta, draft: Draft): Promise<ChatMessage[]> {
  const label = draft.steps ? `draft step ${draft.steps}` : `v${draft.base}`;
  return buildChatMessages(plugin.settings.chatPrompt, draft.turns, await plugin.store.draftPage(meta, draft), label);
}

/** The artifact a chat job works on and its draft, as they are now. */
async function chatTarget(plugin: ArtifactsPlugin, record: JobRecord): Promise<{ meta: ArtifactMeta; draft: Draft }> {
  const meta = plugin.store.getArtifact(record.target!);
  if (!meta) throw new Error("the artifact was deleted");
  const draft = await plugin.store.readDraft(meta);
  if (!draft) throw new Error("the draft was discarded");
  return { meta, draft };
}

/** One message of the chat: the reply's edits, or its whole page, become the draft's next step. */
const runChatTurn: JobHandler["run"] = async (plugin, job, ready, signal, onProgress, check) => {
  const { record } = job;
  let seconds = 0;
  const ask = async (messages: ChatMessage[]) => {
    const result = await chat(ready.connection, ready.apiKey, messages, plugin.http(), { signal, onProgress });
    onProgress(result.content, result.reasoning);
    seconds += result.seconds;
    const reply = parseReply(result.content);
    if (result.finishReason === "length" && !reply.page) throw new Error("The reply stopped at the token limit");
    return { ...reply, content: result.content };
  };

  job.note = undefined;
  const reply = await ask(record.messages);
  let { page } = reply;
  let edits: number | undefined;
  if (reply.edits.length) {
    const { meta, draft } = await chatTarget(plugin, record);
    const applied = applyEdits(await plugin.store.draftPage(meta, draft), reply.edits);
    if ("page" in applied) {
      page = applied.page;
      edits = reply.edits.length;
    } else {
      check();
      job.note = "Edits didn't match, asking for the whole page…";
      const failed = applied.failures.map((f) => `#${f.index + 1} (${f.reason})`).join(", ");
      const retry = await ask([
        ...record.messages,
        { role: "assistant", content: reply.content },
        { role: "user", content: `These edit blocks didn't apply: ${failed}. Reply with the whole updated page in one \`\`\`html code block.` },
      ]);
      if (!retry.page) throw new Error("No page in the reply");
      page = retry.page;
    }
  }
  check();

  const { meta, draft } = await chatTarget(plugin, record);
  const effort = effortOf(ready.connection);
  const turn: Turn = {
    role: "assistant",
    text: reply.prose,
    connection: ready.connection.name,
    model: ready.connection.model,
    ...(effort ? { effort } : {}),
    seconds: Math.round(seconds),
    created: new Date().toISOString(),
  };
  if (page !== null) {
    turn.step = await plugin.store.addStep(meta, draft, page);
    if (edits) turn.edits = edits;
    else turn.wholePage = true;
  }
  draft.turns.push(turn);
  await plugin.store.writeDraft(meta, draft);
};

/** One summarization request: the reply stays in the job, nothing in the artifact changes. */
const runSummarize: JobHandler["run"] = async (plugin, job, ready, signal, onProgress) => {
  const result = await chat(ready.connection, ready.apiKey, job.record.messages, plugin.http(), { signal, onProgress });
  onProgress(result.content, result.reasoning);
};

/** A generate job with a pipeline: sequential step calls, each saved so a retry resumes where it stopped. */
const runPipelineGenerate: JobHandler["run"] = async (plugin, job, ready, signal, onProgress, check) => {
  const { record } = job;
  const pipeline = record.pipeline!;
  const runDir = plugin.store.runDir(pipeline.folder, record.id);

  // The run record on disk is the source of truth; create it on the first run.
  let run: RunRecord;
  try {
    run = await plugin.store.readRunRecord(runDir);
  } catch {
    run = {
      id: record.id,
      template: record.create!.template,
      source: record.create!.source,
      request: record.create!.request,
      created: new Date().toISOString(),
      connectionId: record.connectionId,
      steps: pipeline.steps.map((s) => ({ name: s.name, prompt: s.prompt, file: s.file, status: "pending" })),
      current: 0,
    };
    for (const [i, step] of run.steps.entries()) {
      await plugin.store.writeStepFile(runDir, step.file, stepFileText(step, i, run.request));
    }
    await plugin.store.writeRunRecord(runDir, run);
  }

  const system = record.messages.find((m) => m.role === "system")?.content ?? "";
  const requestPrompt = record.messages.find((m) => m.role === "user")?.content ?? "";

  // Outputs of steps already done (on a resume): read them back from their files.
  const outputs: string[] = [];
  for (let j = 0; j < run.current; j++) {
    const text = await plugin.store.readStepFile(runDir, run.steps[j].file);
    const marker = "\n## Output\n\n";
    const at = text.indexOf(marker);
    outputs.push(at >= 0 ? text.slice(at + marker.length).replace(/\n$/, "") : "");
  }

  let totalSeconds = 0;
  let html = "";

  for (let i = run.current; i < run.steps.length; i++) {
    check();
    const step = run.steps[i];
    step.status = "running";
    run.current = i;
    record.pipeline!.current = i;
    await plugin.store.writeRunRecord(runDir, run);
    job.note = `Step ${i + 1} of ${run.steps.length}: ${step.name}`;

    const messages = buildStepMessages(system, requestPrompt, run.steps, outputs, i);
    const started = Date.now();
    let content: string;
    let thinking = "";
    let result: ChatResult;
    try {
      result = await chat(ready.connection, ready.apiKey, messages, plugin.http(), { signal, onProgress });
      content = result.content;
      thinking = result.reasoning;
      totalSeconds += result.seconds;
    } catch (error) {
      step.status = "failed";
      step.error = errorMessage(error);
      step.seconds = (Date.now() - started) / 1000;
      run.error = step.error;
      await plugin.store.writeRunRecord(runDir, run);
      throw error;
    }
    check();

    const seconds = (Date.now() - started) / 1000;
    // A page-producing step (flagged html, or the last one) whose reply was cut off or has no page fails loudly, never saves a broken page.
    const last = i === run.steps.length - 1;
    const pageStep = step.html || last;
    const { html: page } = pageStep ? extractHtml(content) : { html: null };
    const problem = pageStep ? pageProblem(result.finishReason, page, last) : null;
    if (problem) {
      step.status = "failed";
      step.error = problem;
      run.error = problem;
      await plugin.store.writeStepFile(runDir, step.file, stepFileText(step, i, run.request, content, thinking));
      await plugin.store.writeRunRecord(runDir, run);
      throw new Error(problem);
    }
    if (last) html = page!;

    step.status = "done";
    step.seconds = Math.round(seconds);
    if (result.usage) step.usage = result.usage;
    if (result.thinkSeconds !== undefined) step.thinkSeconds = Math.round(result.thinkSeconds * 10) / 10;
    if (result.genSeconds !== undefined) step.genSeconds = Math.round(result.genSeconds * 10) / 10;
    outputs.push(content);

    await plugin.store.writeStepFile(runDir, step.file, stepFileText(step, i, run.request, content, thinking));
    run.current = i + 1;
    record.pipeline!.current = i + 1;
    await plugin.store.writeRunRecord(runDir, run);
  }

  run.finished = new Date().toISOString();
  await plugin.store.writeRunRecord(runDir, run);
  check();

  const note = await plugin.store.finishArtifact(pipeline.folder, pipeline.notePath, html, {
    request: record.create!.request,
    connection: ready.connection.name,
    model: ready.connection.model,
    seconds: totalSeconds,
  });
  plugin.jobReady(record.title, note.path);
};

const HANDLERS: Record<JobKind, JobHandler> = {
  generate: {
    run: pageRun(async (plugin, { record }, ready, reply) => {
      const note = await plugin.store.createArtifact({
        ...record.create!,
        html: reply.html,
        connection: ready.connection.name,
        model: ready.connection.model,
        seconds: reply.result.seconds,
      });
      plugin.jobReady(record.title, note.path);
    }),
  },
  chat: {
    run: runChatTurn,
    async prepare(plugin, record) {
      const { meta, draft } = await chatTarget(plugin, record);
      while (draft.turns[draft.turns.length - 1]?.error) draft.turns.pop();
      if (draft.turns[draft.turns.length - 1]?.role !== "user") throw new Error("there is no message to send again");
      await plugin.store.writeDraft(meta, draft);
      record.messages = await chatMessages(plugin, meta, draft);
    },
    async fail(plugin, { record, content }, ready, error) {
      const meta = plugin.store.getArtifact(record.target!);
      const draft = meta && (await plugin.store.readDraft(meta));
      if (!meta || draft?.turns[draft.turns.length - 1]?.role !== "user") return;
      const { name, model } = ready.connection;
      const effort = effortOf(ready.connection);
      draft.turns.push({ role: "assistant", text: "", error, ...(content.trim() ? { partial: content } : {}), connection: name, model, ...(effort ? { effort } : {}), created: new Date().toISOString() });
      await plugin.store.writeDraft(meta, draft);
    },
  },
  summarize: {
    run: runSummarize,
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
    const dropped: string[] = [];
    for (const path of (await adapter.list(this.folder)).files) {
      if (!path.endsWith(".json")) continue;
      try {
        const record = JSON.parse(await adapter.read(path)) as JobRecord;
        if (!record.id || !record.title || !Array.isArray(record.messages)) throw new Error("not a job record");
        if (record.device !== this.device || this.jobs.has(record.id)) continue;
        // the one-shot updates the chat replaced
        if ((record.kind as string) === "update") {
          await adapter.remove(path);
          dropped.push(record.title);
        } else records.push(record);
      } catch (error) {
        this.plugin.notify(`Skipped the job record ${path}: ${errorMessage(error)}`);
      }
    }
    if (dropped.length) this.plugin.notify(`Dropped the unfinished updates of ${dropped.join(", ")}: ask again in the chat`);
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
    try {
      await HANDLERS[record.kind].prepare?.(this.plugin, record);
    } catch (error) {
      this.plugin.notify(`Retrying ${record.title} failed: ${errorMessage(error)}`);
      return;
    }
    if (this.jobs.get(id) !== job || job.controller) return;
    record.status = "running";
    record.connectionId = ready.connection.id;
    record.started = new Date().toISOString();
    delete record.error;
    delete record.content;
    Object.assign(job, { controller: new AbortController(), content: "", reasoning: "", startedAt: Date.now() });
    this.trigger("change", job);
    void this.run(job, ready);
  }

  /** Ends the request but keeps the job, as failed. */
  stop(id: string) {
    this.jobs.get(id)?.controller?.abort();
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
    const kept = () => !this.unloaded && this.jobs.get(record.id) === job;
    const check = () => {
      if (!kept() || controller.signal.aborted) throw new AbortedError();
    };
    await this.save(record);
    if (!kept()) return;
    try {
      check();
      let shown = 0;
      const handler = record.kind === "generate" && record.pipeline ? { run: runPipelineGenerate } : HANDLERS[record.kind];
      await handler.run(this.plugin, job, ready, controller.signal, (content, reasoning) => {
        job.content = content;
        job.reasoning = reasoning;
        if (Date.now() - shown < 1000) return;
        shown = Date.now();
        this.trigger("change", job);
      }, check);
      await this.dismiss(record.id);
    } catch (error) {
      if (!kept()) return;
      const message = error instanceof AbortedError ? "Stopped" : errorMessage(error);
      try {
        await HANDLERS[record.kind].fail?.(this.plugin, job, ready, message);
      } catch (failure) {
        this.plugin.notify(`${record.title}: saving the error failed: ${errorMessage(failure)}`);
      }
      if (!kept()) return;
      job.controller = null;
      record.status = "failed";
      record.error = message;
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
