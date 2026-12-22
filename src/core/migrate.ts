// Brings settings saved by an earlier version to the current shape.
import { OLD_UPDATE_PROMPT, STANDARD_PIPELINE } from "../settings";

/** `settings` is `raw` itself when nothing changed; "<backup>" in a note is the caller's to fill. */
export function migrateSettings(raw: Record<string, unknown>): { settings: Record<string, unknown>; notes: string[] } {
  let settings = raw;
  const notes: string[] = [];
  if (!("pipelines" in settings)) {
    settings = { ...settings, pipelines: [STANDARD_PIPELINE], defaultPipeline: STANDARD_PIPELINE.name };
    notes.push(`Added the shipped "${STANDARD_PIPELINE.name}" pipeline and set it as the default`);
  } else if (Array.isArray(settings.pipelines)) {
    // refresh the shipped pipeline when it is still the first shipped one (3 steps, no html flag)
    const oldNames = ["Plan", "Content", "Build the page"];
    const pipelines = settings.pipelines as Record<string, any>[];
    const i = pipelines.findIndex(
      (p) => p && p.name === STANDARD_PIPELINE.name && Array.isArray(p.steps) && p.steps.length === oldNames.length
        && p.steps.every((s: Record<string, any>, j: number) => s?.name === oldNames[j] && !s?.html),
    );
    if (i >= 0) {
      settings = { ...settings, pipelines: pipelines.map((p, j) => (j === i ? STANDARD_PIPELINE : p)) };
      notes.push(`Refreshed the shipped "${STANDARD_PIPELINE.name}" pipeline (now ends with a review step)`);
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
