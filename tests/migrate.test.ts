import { describe, expect, it } from "vitest";
import { migrateSettings } from "../src/core/migrate";
import { OLD_UPDATE_PROMPT } from "../src/settings";

describe("migrateSettings", () => {
  it("removes the default update prompt quietly", () => {
    const { settings, notes } = migrateSettings({ artifactsFolder: "A", updatePrompt: OLD_UPDATE_PROMPT });
    expect(settings).toEqual({ artifactsFolder: "A" });
    expect(notes).toEqual([]);
  });

  it("says where a customised one went", () => {
    const { settings, notes } = migrateSettings({ updatePrompt: "Mine" });
    expect(settings).toEqual({});
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("<backup>");
  });

  it("leaves current settings untouched", () => {
    const raw = { chatPrompt: "Mine" };
    expect(migrateSettings(raw).settings).toBe(raw);
    const current = { connections: [{ perModel: {} }] };
    expect(migrateSettings(current).settings).toBe(current);
  });

  it("moves a connection's reasoning effort to its model", () => {
    const { settings, notes } = migrateSettings({ connections: [{ name: "L", model: "m", reasoningEffort: "high" }] });
    expect(settings).toEqual({ connections: [{ name: "L", model: "m", perModel: { m: { effort: "high" } } }] });
    expect(notes).toEqual([]);
  });

  it("drops an empty reasoning effort quietly", () => {
    const { settings, notes } = migrateSettings({ connections: [{ name: "L", model: "m", reasoningEffort: "" }] });
    expect(settings).toEqual({ connections: [{ name: "L", model: "m", perModel: {} }] });
    expect(notes).toEqual([]);
  });

  it("says when an effort had no model", () => {
    const { settings, notes } = migrateSettings({ connections: [{ name: "L", model: "", reasoningEffort: "high" }] });
    expect(settings).toEqual({ connections: [{ name: "L", model: "", perModel: {} }] });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("<backup>");
    expect(notes[0]).toContain("L");
  });

  it("migrates both old shapes in one call", () => {
    const { settings } = migrateSettings({ updatePrompt: OLD_UPDATE_PROMPT, connections: [{ name: "L", model: "m", reasoningEffort: "low" }] });
    expect(settings).toEqual({ connections: [{ name: "L", model: "m", perModel: { m: { effort: "low" } } }] });
  });
});
