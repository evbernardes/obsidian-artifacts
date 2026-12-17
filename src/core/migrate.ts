// Brings settings saved by an earlier version to the current shape.
import { OLD_UPDATE_PROMPT } from "../settings";

/** `settings` is `raw` itself when nothing changed; "<backup>" in a note is the caller's to fill. */
export function migrateSettings(raw: Record<string, unknown>): { settings: Record<string, unknown>; notes: string[] } {
  if (!("updatePrompt" in raw)) return { settings: raw, notes: [] };
  const { updatePrompt, ...settings } = raw;
  const notes = updatePrompt === OLD_UPDATE_PROMPT ? [] : ["Your update instructions don't fit the chat and were replaced; the old text is in <backup>"];
  return { settings, notes };
}
