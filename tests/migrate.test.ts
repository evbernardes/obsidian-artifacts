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
  });
});
