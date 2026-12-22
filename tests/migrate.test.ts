import { describe, expect, it } from "vitest";
import { migrateSettings } from "../src/core/migrate";
import { DEFAULT_PIPELINE, OLD_UPDATE_PROMPT, SHIPPED_PIPELINES } from "../src/settings";

const standard = SHIPPED_PIPELINES.find((p) => p.name === "Standard")!;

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

  it("refreshes a pristine shipped pipeline and adds the missing shipped ones", () => {
    const old = {
      pipelines: [{ name: "Standard", steps: [{ name: "Plan", prompt: "p" }, { name: "Content", prompt: "c" }, { name: "Build the page", prompt: "b" }, { name: "Review and fix", prompt: "r" }] }],
      defaultPipeline: "Standard",
    };
    const { settings, notes } = migrateSettings(old);
    const names = (settings.pipelines as { name: string }[]).map((p) => p.name);
    expect(names).toEqual(SHIPPED_PIPELINES.map((p) => p.name));
    expect((settings.pipelines as typeof SHIPPED_PIPELINES).find((p) => p.name === "Standard")).toEqual(standard);
    expect(settings.defaultPipeline).toBe("Standard");
    expect(notes.some((n) => n.includes("Refreshed"))).toBe(true);
    expect(notes.some((n) => n.includes("Detailed"))).toBe(true);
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
