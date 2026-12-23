// Brings settings saved by an earlier version to the current shape.
import { DEFAULT_PIPELINE, OLD_STEP_PROMPTS, OLD_UPDATE_PROMPT, type PipelineDef, SHIPPED_PIPELINES } from "../settings";

/** `settings` is `raw` itself when nothing changed; "<backup>" in a note is the caller's to fill. */
export function migrateSettings(raw: Record<string, unknown>): { settings: Record<string, unknown>; notes: string[] } {
  let settings = raw;
  const notes: string[] = [];
  if (!("pipelines" in settings)) {
    settings = { ...settings, pipelines: structuredClone(SHIPPED_PIPELINES), defaultPipeline: DEFAULT_PIPELINE };
    notes.push(`Added the shipped pipelines (${SHIPPED_PIPELINES.map((p) => `"${p.name}"`).join(", ")}) and set "${DEFAULT_PIPELINE}" as the default`);
  } else if (Array.isArray(settings.pipelines)) {
    const updated: string[] = [];
    const pipelines = (settings.pipelines as PipelineDef[]).map((p) => {
      if (!p?.steps?.some?.((s) => OLD_STEP_PROMPTS.has(s?.prompt))) return p;
      updated.push(`"${p.name}"`);
      return { ...p, steps: p.steps.map((s) => ({ ...s, prompt: OLD_STEP_PROMPTS.get(s?.prompt) ?? s?.prompt })) };
    });
    if (updated.length) {
      settings = { ...settings, pipelines };
      notes.push(`Updated the shipped step prompts in ${updated.join(", ")}; the old ones are in <backup>`);
    }
  }
  if ("updatePrompt" in settings) {
    const { updatePrompt, ...rest } = settings;
    if (updatePrompt !== OLD_UPDATE_PROMPT) notes.push("Your update instructions don't fit the chat and were replaced; the old text is in <backup>");
    settings = rest;
  }
  const connections = settings.connections;
  if (Array.isArray(connections) && connections.some((c) => c && typeof c === "object" && "reasoningEffort" in c)) {
    settings = { ...settings, connections: connections.map((c) => (c && typeof c === "object" ? perModelEffort(c, notes) : c)) };
  }
  return { settings, notes };
}

/** reasoningEffort on a connection → perModel[model].effort. */
function perModelEffort(c: Record<string, unknown>, notes: string[]): Record<string, unknown> {
  if (!("reasoningEffort" in c)) return c;
  const { reasoningEffort, ...rest } = c;
  const effort = typeof reasoningEffort === "string" ? reasoningEffort : "";
  const model = typeof rest.model === "string" ? rest.model : "";
  const perModel = { ...((rest.perModel as Record<string, unknown>) ?? {}) };
  if (effort && model) perModel[model] = { effort };
  else if (effort) notes.push(`${String(rest.name ?? "A connection")} had reasoning "${effort}" but no model, so it was dropped; the old settings are in <backup>`);
  return { ...rest, perModel };
}
