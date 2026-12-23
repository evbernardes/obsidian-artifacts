// A pipeline run: the record of a multi-step build, and the messages each step sends.
import type { ChatMessage, ChatResult } from "./connection";
import { changedPage, EDIT_FORMAT, parseReply } from "./edits";
import { extractHtml } from "./html";
import type { PipelineStep } from "./template";

export interface RunStep {
  name: string;
  prompt: string;
  file: string;
  /** The step may produce the HTML page. */
  html?: boolean;
  status: "pending" | "running" | "done" | "failed";
  seconds?: number;
  /** Wall-clock seconds from the first reasoning chunk to the first content chunk. */
  thinkSeconds?: number;
  /** Wall-clock seconds from the first content chunk to the end. */
  genSeconds?: number;
  /** Token counts of the step's call, when the API reports them. */
  usage?: { prompt: number; completion: number; reasoning: number };
  /** The file holding the page as this step left it, when it made one. */
  page?: string;
  error?: string;
}

export interface RunRecord {
  id: string;
  template: string;
  /** "template" | "imported" */
  source: string;
  request: string;
  created: string;
  finished?: string;
  connectionId: string;
  steps: RunStep[];
  /** Index of the step running now, or the one that failed. */
  current: number;
  error?: string;
}

/** The record of a run about to start, every step pending. */
export function newRunRecord(info: Pick<RunRecord, "id" | "template" | "source" | "request" | "connectionId">, steps: PipelineStep[]): RunRecord {
  return { ...info, created: new Date().toISOString(), steps: steps.map((s) => ({ ...s, status: "pending" })), current: 0 };
}

/** run.json's text → the record; throws on a bad shape. */
export function parseRunRecord(text: string): RunRecord {
  const record = JSON.parse(text) as RunRecord;
  const steps = Array.isArray(record?.steps) && record.steps.every(
    (s) => typeof s?.name === "string" && typeof s?.prompt === "string" && typeof s?.file === "string"
      && ["pending", "running", "done", "failed"].includes(s?.status),
  );
  if (!steps || typeof record.id !== "string" || typeof record.template !== "string"
    || typeof record.request !== "string" || typeof record.created !== "string"
    || typeof record.connectionId !== "string" || !Number.isInteger(record.current)) {
    throw new Error("not a pipeline run record");
  }
  return record;
}

const OUTPUT = "\n## Output\n\n";

/** The step file as it lies on disk: header with the prompt and request, the model's thinking when there is one, then the output. An "## Output" line above the output is made a deeper heading, so a resume finds the right one. */
export function stepFileText(step: PipelineStep, index: number, request: string, output?: string, thinking?: string): string {
  const header = `# Step ${index + 1} · ${step.name}\n\n${step.prompt}\n\nRequest: ${request}\n`;
  const think = thinking ? `\n## Thinking\n\n${thinking}\n` : "";
  const above = `${header}${think}`.replace(/^## Output$/gm, "### Output");
  return output === undefined ? above : `${above}${OUTPUT}${output}\n`;
}

/** The output kept in a step file; throws when there is none. */
export function stepOutput(text: string, step: PipelineStep): string {
  const at = text.indexOf(OUTPUT);
  if (at < 0) throw new Error(`${step.file} has no Output section`);
  return text.slice(at + OUTPUT.length).replace(/\n$/, "");
}

/** Why a step's reply cannot be used; null when it can. `page` is what a step that must return the page brought. */
export function replyProblem(finishReason: string | null, page: string | null, needsPage: boolean, isLast: boolean): string | null {
  if (finishReason === "length") return "the reply was cut off at the token limit — raise Max tokens on the connection or ask for less";
  if (needsPage && (!page || !/<html|<!doctype/i.test(page))) return isLast ? "the last step must return the page" : "an html step must return the page in one html block";
  return null;
}

/** The system prompt for a pipeline step that is not the last: plain Markdown, no HTML. */
export const PIPELINE_STEP_SYSTEM = `You are one step of a multi-step build pipeline that will produce a single-file web page.
- Reply in plain Markdown only: no HTML, and nothing in an html code block.
- Do the one thing this step asks for, using the request and the earlier steps' outputs below.
- A later step assembles the page; your reply is only its input.`;

/** The system prompt for a step that may change the page an earlier step built. */
export const PIPELINE_EDIT_SYSTEM = `You correct a single-file HTML page that opens in a sandboxed frame inside Obsidian. The current page is at the end of the message.
- Do what this step asks and keep everything else as it is.
${EDIT_FORMAT}
- When nothing needs to change, say so in one line.`;

/**
 * The messages for step `i`: a system prompt, then one user message with the rendered
 * template prompt, this step's instruction, and each earlier step's output under its name.
 * `outputs` holds the reply text of steps 0..i-1, in order, null for one that made or changed
 * the page: `page` is the page as it is now, sent once. Steps that may produce the page (flagged
 * `html`, and always the last one) get `system`, the generation instructions that require the
 * whole HTML document, or PIPELINE_EDIT_SYSTEM once there is a page to change; every other step
 * gets PIPELINE_STEP_SYSTEM, so it cannot answer with the page.
 */
export function buildStepMessages(system: string, requestPrompt: string, steps: PipelineStep[], outputs: (string | null)[], i: number, page: string | null = null): ChatMessage[] {
  const step = steps[i];
  const earlier = steps.slice(0, i).flatMap((s, j) => (outputs[j] === null ? [] : [`### ${s.name}\n\n${outputs[j]}`])).join("\n\n");
  const user = `${requestPrompt}\n\n## Step ${i + 1} of ${steps.length}: ${step.name}\n\n${step.prompt}${earlier ? `\n\n## Earlier steps\n\n${earlier}` : ""}${page === null ? "" : `\n\n## Current page\n\n\`\`\`html\n${page}\n\`\`\``}\n`;
  const pageSystem = page === null ? system : PIPELINE_EDIT_SYSTEM;
  return [
    { role: "system", content: step.html || i === steps.length - 1 ? pageSystem : PIPELINE_STEP_SYSTEM },
    { role: "user", content: user },
  ];
}

/** What a run needs from outside: the model, its folder, and `check`, which throws once the run is no longer wanted. */
export interface RunIo {
  ask(messages: ChatMessage[]): Promise<ChatResult>;
  read(file: string): Promise<string>;
  write(file: string, text: string): Promise<void>;
  save(run: RunRecord): Promise<void>;
  check(): void;
}

/** Runs the steps left, saving each as it ends, so a later call resumes at the one that failed. Returns the page. */
export async function runSteps(run: RunRecord, system: string, requestPrompt: string, io: RunIo): Promise<string> {
  const outputs: (string | null)[] = [];
  let page: string | null = null;
  for (const step of run.steps.slice(0, run.current)) {
    if (step.page) page = await io.read(step.page);
    outputs.push(step.page ? null : stepOutput(await io.read(step.file), step));
  }

  for (let i = run.current; i < run.steps.length; i++) {
    io.check();
    const step = run.steps[i];
    const last = i === run.steps.length - 1;
    const started = Date.now();
    step.status = "running";
    delete step.error;
    delete run.error;
    await io.save(run);
    try {
      const needsPage = last || !!step.html;
      const messages = buildStepMessages(system, requestPrompt, run.steps, outputs, i, page);
      delete step.usage;
      const ask = async (messages: ChatMessage[], keep: string) => {
        const result = await io.ask(messages);
        io.check();
        const { usage } = result;
        if (usage) step.usage = { prompt: usage.prompt + (step.usage?.prompt ?? 0), completion: usage.completion + (step.usage?.completion ?? 0), reasoning: usage.reasoning + (step.usage?.reasoning ?? 0) };
        if (result.thinkSeconds !== undefined) step.thinkSeconds = Math.round(result.thinkSeconds * 10) / 10;
        if (result.genSeconds !== undefined) step.genSeconds = Math.round(result.genSeconds * 10) / 10;
        await io.write(step.file, stepFileText(step, i, run.request, keep + result.content, result.reasoning));
        return result;
      };

      const result = await ask(messages, "");
      let made: string | null = null;
      if (needsPage && page !== null) {
        const cut = replyProblem(result.finishReason, null, false, last);
        if (cut) throw new Error(cut);
        const changed = await changedPage(page, parseReply(result.content), async (request) => {
          const whole = await ask([...messages, { role: "assistant", content: result.content }, { role: "user", content: request }], `${result.content}\n\n---\n\n`);
          const problem = replyProblem(whole.finishReason, null, false, last);
          if (problem) throw new Error(problem);
          return parseReply(whole.content);
        });
        // a reply that changes nothing keeps the page
        made = changed.page ?? page;
      } else {
        if (needsPage) made = extractHtml(result.content).html;
        const problem = replyProblem(result.finishReason, made, needsPage, last);
        if (problem) throw new Error(problem);
      }
      if (made !== null) {
        page = made;
        step.page = step.file.replace(/\.md$/, ".html");
        await io.write(step.page, made);
      }
      outputs.push(made === null ? result.content : null);
    } catch (error) {
      step.status = "failed";
      step.seconds = Math.round((Date.now() - started) / 1000);
      step.error = run.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      await io.save(run);
      throw error;
    }
    step.status = "done";
    step.seconds = Math.round((Date.now() - started) / 1000);
    run.current = i + 1;
    await io.save(run);
  }
  if (!page) throw new Error("the run made no page");
  return page;
}
