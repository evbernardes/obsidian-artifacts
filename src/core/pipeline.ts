// A pipeline run: the record of a multi-step build, and the messages each step sends.
import type { ChatMessage } from "./connection";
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

/** The step file as it lies on disk: header with the prompt and request, the model's thinking when there is one, then the output. Thinking stays above Output, so a resume reads only the output. */
export function stepFileText(step: PipelineStep, index: number, request: string, output?: string, thinking?: string): string {
  const header = `# Step ${index + 1} · ${step.name}\n\n${step.prompt}\n\nRequest: ${request}\n`;
  const think = thinking ? `\n## Thinking\n\n${thinking}\n` : "";
  return output === undefined ? `${header}${think}` : `${header}${think}\n## Output\n\n${output}\n`;
}

/** Why a page-producing step's reply cannot be saved as the page; null when it can. A reply cut off at the token limit must fail loudly, not save a page whose script is truncated. */
export function pageProblem(finishReason: string | null, page: string | null, isLast: boolean): string | null {
  if (finishReason === "length") return "the reply was cut off at the token limit — raise Max tokens on the connection or make the page shorter";
  if (!page || !/<html|<!doctype/i.test(page)) return isLast ? "the last step must return the page" : "an html step must return the page in one html block";
  return null;
}

/** The system prompt for a pipeline step that is not the last: plain Markdown, no HTML. */
export const PIPELINE_STEP_SYSTEM = `You are one step of a multi-step build pipeline that will produce a single-file web page.
- Reply in plain Markdown only: no HTML, and nothing in an html code block.
- Do the one thing this step asks for, using the request and the earlier steps' outputs below.
- The last step of the pipeline assembles the page; your reply is only its input.`;

/**
 * The messages for step `i`: a system prompt, then one user message with the rendered
 * template prompt, this step's instruction, and each earlier step's output under its name.
 * `outputs` holds the reply text of steps 0..i-1, in order. Steps that may produce the page
 * (flagged `html`, and always the last one) get `system`, the generation instructions that
 * require the whole HTML document; every other step gets PIPELINE_STEP_SYSTEM, so it cannot
 * answer with the page.
 */
export function buildStepMessages(system: string, requestPrompt: string, steps: PipelineStep[], outputs: string[], i: number): ChatMessage[] {
  const step = steps[i];
  const earlier = steps.slice(0, i).map((s, j) => `### ${s.name}\n\n${outputs[j]}`).join("\n\n");
  const user = `${requestPrompt}\n\n## Step ${i + 1} of ${steps.length}: ${step.name}\n\n${step.prompt}${earlier ? `\n\n## Earlier steps\n\n${earlier}` : ""}\n`;
  return [
    { role: "system", content: step.html || i === steps.length - 1 ? system : PIPELINE_STEP_SYSTEM },
    { role: "user", content: user },
  ];
}
