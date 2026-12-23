import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../src/core/connection";
import { buildStepMessages, newRunRecord, parseRunRecord, PIPELINE_EDIT_SYSTEM, PIPELINE_STEP_SYSTEM, replyProblem, type RunIo, type RunRecord, runSteps, stepFileText, stepOutput } from "../src/core/pipeline";
import type { PipelineStep } from "../src/core/template";

const steps: PipelineStep[] = [
  { name: "Gather requirements", prompt: "Collect everything the page must contain.", file: "step-1-gather-requirements.md" },
  { name: "Plan the layout", prompt: "Sketch the page structure.", file: "step-2-plan-the-layout.md" },
  { name: "Build", prompt: "Produce the whole page in one html block.", file: "step-3-build.md" },
];

const record: RunRecord = {
  id: "abc123",
  template: "Reading list",
  source: "template",
  request: "Generated from Reading list",
  created: "2026-12-22T12:00:00.000Z",
  connectionId: "conn-1",
  steps: steps.map((s) => ({ ...s, status: "pending" as const })),
  current: 0,
};

describe("newRunRecord", () => {
  it("keeps the html flag, so the build step gets the page instructions", () => {
    const run = newRunRecord({ id: "a", template: "T", source: "template", request: "r", connectionId: "c" }, [{ ...steps[0], html: true }, steps[1]]);
    expect(run.steps.map((s) => [s.html, s.status])).toEqual([[true, "pending"], [undefined, "pending"]]);
    expect(buildStepMessages("gen system", "req", run.steps, [], 0)[0].content).toBe("gen system");
  });
});

describe("parseRunRecord", () => {
  it("round-trips a valid record", () => {
    const parsed = parseRunRecord(JSON.stringify(record));
    expect(parsed.id).toBe("abc123");
    expect(parsed.steps).toHaveLength(3);
    expect(parsed.current).toBe(0);
  });

  it("rejects invalid JSON", () => {
    expect(() => parseRunRecord("not json")).toThrow();
  });

  it("rejects a bad shape", () => {
    expect(() => parseRunRecord(JSON.stringify({ id: "x" }))).toThrow(/not a pipeline run record/);
    expect(() => parseRunRecord(JSON.stringify({ ...record, steps: "not-a-list" }))).toThrow(/not a pipeline run record/);
    expect(() => parseRunRecord(JSON.stringify({ ...record, steps: [{ name: "x" }] }))).toThrow(/not a pipeline run record/);
    expect(() => parseRunRecord(JSON.stringify({ ...record, current: "zero" }))).toThrow(/not a pipeline run record/);
  });

  it("rejects a bad step status", () => {
    const bad = { ...record, steps: [{ ...record.steps[0], status: "unknown" }] };
    expect(() => parseRunRecord(JSON.stringify(bad))).toThrow(/not a pipeline run record/);
  });
});

describe("stepFileText", () => {
  it("renders the header without output", () => {
    const text = stepFileText(steps[0], 0, "Generated from Reading list");
    expect(text).toBe("# Step 1 · Gather requirements\n\nCollect everything the page must contain.\n\nRequest: Generated from Reading list\n");
    expect(text).not.toContain("## Output");
  });

  it("appends the output under a heading", () => {
    const text = stepFileText(steps[0], 0, "Generated from Reading list", "The page needs a search box.");
    expect(text).toContain("# Step 1 · Gather requirements");
    expect(text).toContain("## Output\n\nThe page needs a search box.\n");
  });

  it("keeps the thinking above the output, so a resume reads only the output", () => {
    const text = stepFileText(steps[0], 0, "Generated from Reading list", "The page needs a search box.", "Let me think…");
    expect(text).toContain("## Thinking\n\nLet me think…\n");
    expect(text.indexOf("## Thinking")).toBeLessThan(text.indexOf("## Output"));
    expect(stepOutput(text, steps[0])).toBe("The page needs a search box.");
  });

  it("finds the output when the thinking has an Output heading too, and says when there is none", () => {
    expect(stepOutput(stepFileText(steps[0], 0, "req", "real", "draft:\n\n## Output\n\nnot this"), steps[0])).toBe("real");
    expect(() => stepOutput(stepFileText(steps[0], 0, "req"), steps[0])).toThrow(/no Output section/);
  });

  it("omits the thinking section when there is none", () => {
    expect(stepFileText(steps[0], 0, "req", "out")).not.toContain("## Thinking");
    expect(stepFileText(steps[0], 0, "req", "out", "")).not.toContain("## Thinking");
  });
});

describe("replyProblem", () => {
  const page = "<!DOCTYPE html><html></html>";

  it("refuses any reply cut off at the token limit, a page or not", () => {
    expect(replyProblem("length", page, true, true)).toMatch(/cut off at the token limit/);
    expect(replyProblem("length", null, false, false)).toMatch(/cut off at the token limit/);
  });

  it("requires a whole page from the last step, and from any html step", () => {
    expect(replyProblem("stop", null, true, true)).toBe("the last step must return the page");
    expect(replyProblem("stop", "no html here", true, true)).toBe("the last step must return the page");
    expect(replyProblem("stop", null, true, false)).toBe("an html step must return the page in one html block");
  });

  it("accepts a whole page, and prose from the other steps", () => {
    expect(replyProblem("stop", page, true, true)).toBeNull();
    expect(replyProblem(null, null, false, false)).toBeNull();
  });
});

/** A run over files in memory; each reply is a text, or an error to throw. */
function harness(replies: (string | Error)[]) {
  const files = new Map<string, string>();
  const asked: ChatMessage[][] = [];
  const io: RunIo = {
    async ask(messages) {
      asked.push(messages);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return { content: reply ?? "", reasoning: "", finishReason: "stop", seconds: 1 };
    },
    read: async (file) => {
      if (!files.has(file)) throw new Error(`${file} is missing`);
      return files.get(file)!;
    },
    write: async (file, text) => void files.set(file, text),
    save: async (run) => void files.set("run.json", JSON.stringify(run)),
    check: () => {},
  };
  const saved = () => parseRunRecord(files.get("run.json")!);
  return { files, asked, io, saved, replies };
}

describe("runSteps", () => {
  const html = (body: string) => `<!DOCTYPE html>\n<html><body>${body}</body></html>`;
  const start = () => newRunRecord({ id: "a", template: "T", source: "template", request: "r", connectionId: "c" }, steps);

  it("resumes at the failed step with the earlier outputs, and clears the old error", async () => {
    const h = harness(["needs a search box", new Error("no network")]);
    await expect(runSteps(start(), "sys", "req", h.io)).rejects.toThrow("no network");
    expect(h.saved()).toMatchObject({ current: 1, error: "Error: no network" });
    expect(h.saved().steps.map((s) => s.status)).toEqual(["done", "failed", "pending"]);

    h.replies.push("one column", html("x"));
    expect(await runSteps(h.saved(), "sys", "req", h.io)).toBe(html("x"));
    expect(h.asked).toHaveLength(4);
    expect(h.asked[2][1].content).toContain("### Gather requirements\n\nneeds a search box");
    expect(h.saved().error).toBeUndefined();
    expect(h.saved().steps[1].error).toBeUndefined();
  });

  it("returns the page again when only saving the artifact had failed", async () => {
    const h = harness(["a", "b", html("x")]);
    await runSteps(start(), "sys", "req", h.io);
    expect(await runSteps(h.saved(), "sys", "req", h.io)).toBe(html("x"));
    expect(h.asked).toHaveLength(3);
  });

  const built: PipelineStep[] = [{ ...steps[0] }, { ...steps[1], html: true }, steps[2]];
  const startBuilt = () => newRunRecord({ id: "a", template: "T", source: "template", request: "r", connectionId: "c" }, built);
  const edit = (from: string, to: string) => `<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;

  it("applies a review step's edits to the built page, sent once", async () => {
    const h = harness(["a", html("one"), edit("one", "two").replace("one", html("one").split("\n")[1]).replace("two", html("two").split("\n")[1])]);
    expect(await runSteps(startBuilt(), "sys", "req", h.io)).toBe(html("two"));
    const [system, user] = h.asked[2];
    expect(system.content).toBe(PIPELINE_EDIT_SYSTEM);
    expect(user.content.split("<body>one</body>")).toHaveLength(2);
    expect(await runSteps(h.saved(), "sys", "req", h.io)).toBe(html("two"));
  });

  it("asks for the whole page when an edit doesn't fit, and keeps the page when nothing changes", async () => {
    const h = harness(["a", html("one"), edit("missing", "x"), html("three")]);
    expect(await runSteps(startBuilt(), "sys", "req", h.io)).toBe(html("three"));
    expect(h.asked[3].at(-1)!.content).toContain("#1 (not found)");
    const same = harness(["a", html("one"), "Nothing to fix."]);
    expect(await runSteps(startBuilt(), "sys", "req", same.io)).toBe(html("one"));
  });

  it("fails a last step without a page, keeping its reply", async () => {
    const h = harness(["a", "b", "Sorry, no."]);
    await expect(runSteps(start(), "sys", "req", h.io)).rejects.toThrow("the last step must return the page");
    expect(h.files.get(steps[2].file)).toContain("Sorry, no.");
    expect(h.saved().current).toBe(2);
  });
});

describe("buildStepMessages", () => {
  it("sends the pipeline system prompt, not the generation one, for a step that is not last", () => {
    const messages = buildStepMessages("You are a helpful assistant.", "A page about knots.", steps, [], 0);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: "system", content: PIPELINE_STEP_SYSTEM });
    expect(messages[0].content).not.toContain("HTML document");
  });

  it("keeps the given system prompt for the last step, which must return the page", () => {
    const messages = buildStepMessages("You are a helpful assistant.", "A page about knots.", steps, ["a", "b"], 2);
    expect(messages[0]).toEqual({ role: "system", content: "You are a helpful assistant." });
  });

  it("sends the generation system to a non-last step flagged html", () => {
    const flagged = [{ ...steps[0], html: true }, steps[1], steps[2]];
    const messages = buildStepMessages("gen system", "req", flagged, [], 0);
    expect(messages[0]).toEqual({ role: "system", content: "gen system" });
  });

  it("sends only the system prompt and one user message for step 0", () => {
    const messages = buildStepMessages("You are a helpful assistant.", "A page about knots.", steps, [], 0);
    expect(messages).toHaveLength(2);
    expect(messages[1].role).toBe("user");
    expect(messages[1].content).toContain("A page about knots.");
    expect(messages[1].content).toContain("## Step 1 of 3: Gather requirements");
    expect(messages[1].content).toContain("Collect everything the page must contain.");
    expect(messages[1].content).not.toContain("Earlier steps");
  });

  it("includes only prior steps' outputs, never later ones", () => {
    const outputs = ["Needs a search box.", "Single column, header on top."];
    const messages = buildStepMessages("system", "request", steps, outputs, 2);
    const user = messages[1].content;
    expect(user).toContain("## Step 3 of 3: Build");
    expect(user).toContain("### Gather requirements\n\nNeeds a search box.");
    expect(user).toContain("### Plan the layout\n\nSingle column, header on top.");
    // step 2's own prompt is there, but no output from step 2 itself
    expect(user).toContain("Produce the whole page in one html block.");
  });

  it("includes one prior output for step 1", () => {
    const messages = buildStepMessages("system", "request", steps, ["Needs a search box."], 1);
    const user = messages[1].content;
    expect(user).toContain("## Step 2 of 3: Plan the layout");
    expect(user).toContain("### Gather requirements\n\nNeeds a search box.");
    expect(user).not.toContain("### Plan the layout\n\n");
    expect(user).not.toContain("### Build");
  });
});
