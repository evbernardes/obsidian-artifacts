// The record of a request running in the background, and how it reads in a list.
import type { NewArtifact } from "./artifact";
import type { ChatMessage } from "./connection";
import type { PipelineStep } from "./template";

export type JobKind = "generate" | "chat" | "summarize";
export type JobStatus = "running" | "failed" | "interrupted";

export interface JobRecord {
  id: string;
  kind: JobKind;
  /** Artifact name: the new one for generate, the target's for chat. */
  title: string;
  device: string;
  status: JobStatus;
  /** ISO time. */
  started: string;
  connectionId: string;
  messages: ChatMessage[];
  /** generate: everything createArtifact needs but the reply. */
  create?: Omit<NewArtifact, "html" | "connection" | "model" | "seconds">;
  /** generate with a pipeline: the artifact shell, the steps and the one running now. */
  pipeline?: { folder: string; notePath: string; steps: PipelineStep[]; current: number };
  /** chat: the artifact note's path. */
  target?: string;
  /** summarize: the path of the artifact note whose chat it condenses. */
  about?: string;
  error?: string;
  /** The reply so far, kept when the job failed or was stopped. */
  content?: string;
}

const MAX_ERROR = 200;

/** Records left "running" by this device were cut off: they become "interrupted". */
export function markInterrupted(records: JobRecord[], device: string): JobRecord[] {
  return records.map((r) => (r.device === device && r.status === "running" ? { ...r, status: "interrupted" } : r));
}

export function jobLine(status: JobStatus, seconds: number, chars: number, error?: string): string {
  if (status === "interrupted") return "Interrupted";
  if (status === "failed") return `Failed: ${(error ?? "").slice(0, MAX_ERROR)}`;
  return `Running · ${Math.round(seconds)} s · ${chars.toLocaleString("en-US")} chars`;
}

export function newJobId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6).padEnd(4, "0");
}
