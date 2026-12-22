// Brings settings saved by an earlier version to the current shape.
import { DEFAULT_PIPELINE, OLD_UPDATE_PROMPT, SHIPPED_PIPELINES } from "../settings";

/** Step-name shapes of the shipped pipelines from earlier versions, so a pristine one is refreshed and a customised one is left alone. */
const OLD_SHIPPED_STEP_NAMES: Record<string, string[][]> = {
  Standard: [
    ["Plan", "Content", "Build the page"],
    ["Plan", "Content", "Build the page", "Review and fix"],
  ],
};

/** `settings` is `raw` itself when nothing changed; "<backup>" in a note is the caller's to fill. */
export function migrateSettings(raw: Record<string, unknown>): { settings: Record<string, unknown>; notes: string[] } {
  let settings = raw;
  const notes: string[] = [];
  if (!("pipelines" in settings)) {
    settings = { ...settings, pipelines: SHIPPED_PIPELINES, defaultPipeline: DEFAULT_PIPELINE };
    notes.push(`Added the shipped pipelines (${SHIPPED_PIPELINES.map((p) => `"${p.name}"`).join(", ")}) and set "${DEFAULT_PIPELINE}" as the default`);
  } else if (Array.isArray(settings.pipelines)) {
    const pipelines = settings.pipelines as Record<string, any>[];
    const out = pipelines.map((p) => {
      const shipped = SHIPPED_PIPELINES.find((s) => s.name === p?.name);
      const oldShapes = OLD_SHIPPED_STEP_NAMES[p?.name ?? ""] ?? [];
      const isPristineOld = shipped && Array.isArray(p?.steps)
        && oldShapes.some((names) => names.length === p.steps.length && p.steps.every((s: Record<string, any>, j: number) => s?.name === names[j]));
      if (isPristineOld) {
        notes.push(`Refreshed the shipped "${shipped.name}" pipeline`);
        return shipped;
      }
      return p;
    });
    let changed = out.some((p, i) => p !== pipelines[i]);
    // add missing shipped pipelines only when a shipped one is already there, so an emptied list stays empty
    if (out.some((p) => SHIPPED_PIPELINES.some((s) => s.name === p?.name))) {
      for (const shipped of SHIPPED_PIPELINES) {
        if (!out.some((p) => p?.name === shipped.name)) {
          out.push(shipped);
          changed = true;
          notes.push(`Added the shipped "${shipped.name}" pipeline`);
        }
      }
    }
    if (changed) settings = { ...settings, pipelines: out };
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
