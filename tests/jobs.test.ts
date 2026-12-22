import { describe, expect, it } from "vitest";
import { jobLine, type JobRecord, markInterrupted, newJobId } from "../src/core/jobs";

const record = (id: string, device: string, status: JobRecord["status"]): JobRecord => ({
  id,
  kind: "generate",
  title: id,
  device,
  status,
  started: "2026-01-01T00:00:00.000Z",
  connectionId: "c",
  messages: [],
});

describe("jobs", () => {
  it("interrupts only this device's running records", () => {
    const records = [record("a", "here", "running"), record("b", "here", "failed"), record("c", "there", "running")];
    const out = markInterrupted(records, "here");
    expect(out.map((r) => r.status)).toEqual(["interrupted", "failed", "running"]);
    expect(out[1]).toBe(records[1]);
    expect(out[2]).toBe(records[2]);
  });

  it("writes a line for each status", () => {
    expect(jobLine("running", 41.6, 12345)).toBe("Running · 42 s · 12,345 chars");
    expect(jobLine("interrupted", 0, 0)).toBe("Interrupted");
    expect(jobLine("failed", 0, 0, "x".repeat(300))).toBe(`Failed: ${"x".repeat(200)}`);
  });

  it("makes new ids", () => {
    expect(new Set(Array.from({ length: 100 }, newJobId)).size).toBe(100);
  });

  it("round-trips a pipeline generate record through JSON", () => {
    const withPipeline: JobRecord = {
      ...record("p1", "here", "running"),
      create: { name: "Test", template: "T", source: "template", request: "Generated from T" },
      pipeline: {
        folder: "Artifacts/Test",
        notePath: "Artifacts/Test/Test.md",
        steps: [
          { name: "Gather", prompt: "Collect requirements.", file: "step-1-gather.md" },
          { name: "Build", prompt: "Make the page.", file: "step-2-build.md" },
        ],
        current: 1,
      },
    };
    const parsed = JSON.parse(JSON.stringify(withPipeline)) as JobRecord;
    expect(parsed.pipeline?.current).toBe(1);
    expect(parsed.pipeline?.steps).toHaveLength(2);
    expect(parsed.pipeline?.steps[0].prompt).toBe("Collect requirements.");
    expect(parsed.pipeline?.folder).toBe("Artifacts/Test");
  });

  it("leaves pipeline absent on a plain generate record", () => {
    const parsed = JSON.parse(JSON.stringify(record("p2", "here", "running"))) as JobRecord;
    expect(parsed.pipeline).toBeUndefined();
  });
});
