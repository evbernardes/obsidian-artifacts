// A pipeline run: the record of a multi-step build, and the messages each step sends.
import type { ChatMessage } from "./connection";
import type { PipelineStep } from "./template";

export interface RunStep {
  name: string;
  prompt: string;
  file: string;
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

/**
 * The messages for step `i`: the system prompt, then one user message with the rendered
 * template prompt, this step's instruction, and each earlier step's output under its name.
 * `outputs` holds the reply text of steps 0..i-1, in order.
 */
export function buildStepMessages(system: string, requestPrompt: string, steps: PipelineStep[], outputs: string[], i: number): ChatMessage[] {
  const step = steps[i];
  const earlier = steps.slice(0, i).map((s, j) => `### ${s.name}\n\n${outputs[j]}`).join("\n\n");
  const user = `${requestPrompt}\n\n## Step ${i + 1} of ${steps.length}: ${step.name}\n\n${step.prompt}${earlier ? `\n\n## Earlier steps\n\n${earlier}` : ""}\n`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
