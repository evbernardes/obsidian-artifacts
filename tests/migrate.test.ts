import { describe, expect, it } from "vitest";
import { migrateSettings } from "../src/core/migrate";
import { DEFAULT_PIPELINE, OLD_STEP_PROMPTS, OLD_UPDATE_PROMPT, SHIPPED_PIPELINES } from "../src/settings";

describe("migrateSettings", () => {
  it("adds all shipped pipelines on first load, with Standard as the default", () => {
    const { settings, notes } = migrateSettings({ artifactsFolder: "A" });
    expect(settings.artifactsFolder).toBe("A");
    expect(settings.pipelines).toEqual(SHIPPED_PIPELINES);
    expect(settings.defaultPipeline).toBe(DEFAULT_PIPELINE);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(`"${DEFAULT_PIPELINE}"`);
  });

  it("leaves saved pipelines untouched when no shipped name is present", () => {
    const raw = { pipelines: [{ name: "Mine", steps: [{ name: "A", prompt: "a" }, { name: "B", prompt: "b" }] }], defaultPipeline: "Mine" };
    expect(migrateSettings(raw).settings).toBe(raw);
  });

  it("leaves an emptied pipeline list empty", () => {
    const raw = { pipelines: [], defaultPipeline: "" };
    expect(migrateSettings(raw).settings).toBe(raw);
  });

  it("updates only the steps still using an old shipped prompt, wherever they are", () => {
    const [[oldBuild, build], [oldReview, review]] = [...OLD_STEP_PROMPTS];
    const raw = { pipelines: [{ name: "Mine", steps: [{ name: "Draft", prompt: "my own" }, { name: "B", prompt: oldBuild, html: true }, { name: "R", prompt: oldReview }] }], defaultPipeline: "Mine" };
    const { settings, notes } = migrateSettings(raw);
    expect(settings.pipelines).toEqual([{ name: "Mine", steps: [{ name: "Draft", prompt: "my own" }, { name: "B", prompt: build, html: true }, { name: "R", prompt: review }] }]);
    expect(notes).toEqual([expect.stringMatching(/"Mine".*<backup>/)]);
    expect(migrateSettings(settings).settings).toBe(settings);
  });

  it("does not bring back a deleted shipped pipeline", () => {
    const raw = { pipelines: SHIPPED_PIPELINES.filter((p) => p.name !== "Direct"), defaultPipeline: "Standard" };
    expect(migrateSettings(raw).settings).toBe(raw);
  });

  it("leaves a customised pipeline with a shipped name alone", () => {
    const raw = { pipelines: [{ name: "Standard", steps: [{ name: "Mine", prompt: "x" }, { name: "Yours", prompt: "y" }] }] };
    const { settings } = migrateSettings(raw);
    expect((settings.pipelines as { name: string; steps: unknown[] }[]).find((p) => p.name === "Standard")!.steps).toEqual(raw.pipelines[0].steps);
  });

  it("removes the default update prompt quietly", () => {
    const { settings, notes } = migrateSettings({ artifactsFolder: "A", updatePrompt: OLD_UPDATE_PROMPT });
    expect(settings).toEqual({ artifactsFolder: "A", pipelines: SHIPPED_PIPELINES, defaultPipeline: DEFAULT_PIPELINE });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(DEFAULT_PIPELINE);
  });

  it("says where a customised one went", () => {
    const { settings, notes } = migrateSettings({ updatePrompt: "Mine" });
    expect(settings).toEqual({ pipelines: SHIPPED_PIPELINES, defaultPipeline: DEFAULT_PIPELINE });
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain("<backup>");
  });

  it("leaves current settings untouched", () => {
    const raw = { chatPrompt: "Mine", pipelines: [], defaultPipeline: "" };
    expect(migrateSettings(raw).settings).toBe(raw);
    const current = { connections: [{ perModel: {} }], pipelines: [], defaultPipeline: "" };
    expect(migrateSettings(current).settings).toBe(current);
  });

  it("moves a connection's reasoning effort to its model", () => {
    const { settings, notes } = migrateSettings({ connections: [{ name: "L", model: "m", reasoningEffort: "high" }] });
    expect(settings).toEqual(withPipelines({ connections: [{ name: "L", model: "m", perModel: { m: { effort: "high" } } }] }));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(DEFAULT_PIPELINE);
  });

  it("drops an empty reasoning effort quietly", () => {
    const { settings, notes } = migrateSettings({ connections: [{ name: "L", model: "m", reasoningEffort: "" }] });
    expect(settings).toEqual(withPipelines({ connections: [{ name: "L", model: "m", perModel: {} }] }));
    expect(notes).toHaveLength(1);
  });

  it("says when an effort had no model", () => {
    const { settings, notes } = migrateSettings({ connections: [{ name: "L", model: "", reasoningEffort: "high" }] });
    expect(settings).toEqual(withPipelines({ connections: [{ name: "L", model: "", perModel: {} }] }));
    expect(notes).toHaveLength(2);
    expect(notes[1]).toContain("<backup>");
    expect(notes[1]).toContain("L");
  });

  it("migrates both old shapes in one call", () => {
    const { settings } = migrateSettings({ updatePrompt: OLD_UPDATE_PROMPT, connections: [{ name: "L", model: "m", reasoningEffort: "low" }] });
    expect(settings).toEqual(withPipelines({ connections: [{ name: "L", model: "m", perModel: { m: { effort: "low" } } }] }));
  });
});

/** What old-shape settings look like after the shipped pipelines were added. */
function withPipelines(settings: Record<string, unknown>) {
  return { ...settings, pipelines: SHIPPED_PIPELINES, defaultPipeline: DEFAULT_PIPELINE };
}
