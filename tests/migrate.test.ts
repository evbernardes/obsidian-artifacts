import { describe, expect, it } from "vitest";
import { migrateSettings } from "../src/core/migrate";
import { OLD_UPDATE_PROMPT, STANDARD_PIPELINE } from "../src/settings";

describe("migrateSettings", () => {
  it("adds the shipped standard pipeline when the settings have none", () => {
    const { settings, notes } = migrateSettings({ artifactsFolder: "A" });
    expect(settings.artifactsFolder).toBe("A");
    expect(settings.pipelines).toEqual([STANDARD_PIPELINE]);
    expect(settings.defaultPipeline).toBe(STANDARD_PIPELINE.name);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(STANDARD_PIPELINE.name);
  });

  it("leaves saved pipelines untouched", () => {
    const raw = { pipelines: [{ name: "Mine", steps: [{ name: "A", prompt: "a" }, { name: "B", prompt: "b" }] }], defaultPipeline: "Mine" };
    expect(migrateSettings(raw).settings).toBe(raw);
  });

  it("refreshes the first shipped Standard pipeline to the one with a review step", () => {
    const old = {
      pipelines: [{ name: "Standard", steps: [{ name: "Plan", prompt: "p" }, { name: "Content", prompt: "c" }, { name: "Build the page", prompt: "b" }] }],
      defaultPipeline: "Standard",
    };
    const { settings, notes } = migrateSettings(old);
    expect(settings.pipelines).toEqual([STANDARD_PIPELINE]);
    expect(settings.defaultPipeline).toBe("Standard");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("Refreshed");
  });

  it("leaves a customised Standard pipeline alone", () => {
    const raw = { pipelines: [{ name: "Standard", steps: [{ name: "Mine", prompt: "x" }, { name: "Yours", prompt: "y" }] }] };
    expect(migrateSettings(raw).settings).toBe(raw);
  });

  it("removes the default update prompt quietly", () => {
    const { settings, notes } = migrateSettings({ artifactsFolder: "A", updatePrompt: OLD_UPDATE_PROMPT });
    expect(settings).toEqual({ artifactsFolder: "A", pipelines: [STANDARD_PIPELINE], defaultPipeline: STANDARD_PIPELINE.name });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(STANDARD_PIPELINE.name);
  });

  it("says where a customised one went", () => {
    const { settings, notes } = migrateSettings({ updatePrompt: "Mine" });
    expect(settings).toEqual({ pipelines: [STANDARD_PIPELINE], defaultPipeline: STANDARD_PIPELINE.name });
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
    expect(notes[0]).toContain(STANDARD_PIPELINE.name);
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

/** What old-shape settings look like after the shipped pipeline was added. */
function withPipelines(settings: Record<string, unknown>) {
  return { ...settings, pipelines: [STANDARD_PIPELINE], defaultPipeline: STANDARD_PIPELINE.name };
}
