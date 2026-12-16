// Prompt templates: a Markdown note whose frontmatter declares the form
// fields and whose body is the prompt, written with Mustache tags.
import Mustache from "mustache";

export const FIELD_TYPES = ["text", "textarea", "select", "checks", "lines", "file"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Characters of a file kept in the prompt unless the field sets max. */
export const DEFAULT_FILE_MAX = 200000;

export interface TemplateField {
  key: string;
  label: string;
  type: FieldType;
  tab: string;
  hint: string;
  default: string | string[];
  options: string[];
  required: boolean;
  /** file fields: characters kept. */
  max: number;
}

/** The text read from a file field's file. */
export interface FileText {
  name: string;
  text: string;
  /** Characters in the file before cutting. */
  length: number;
}
export type FileTexts = Record<string, FileText>;

export function clipText(name: string, text: string, max: number): FileText {
  return { name, text: text.length > max ? text.slice(0, max) : text, length: text.length };
}

export interface ArtifactTemplate {
  path: string;
  name: string;
  description: string;
  tabs: string[];
  fields: TemplateField[];
  /** Mustache string for the new artifact's name. */
  artifactName: string;
  /** Overrides the generation instructions of the settings when set. */
  system: string;
  body: string;
}

export type FormValue = string | string[];
export type FormValues = Record<string, FormValue>;

export interface CustomRow {
  name: string;
  value: string;
}

export class TemplateError extends Error {
  constructor(public path: string, public problems: string[]) {
    super(`${path}: ${problems.join("; ")}`);
    this.name = "TemplateError";
  }
}

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(["today", "custom"]);

function asString(value: unknown): string {
  if (value === undefined || value === null) return "";
  return String(value);
}

function asStrings(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) return value.map(asString);
  return [asString(value)];
}

/** A template from its frontmatter and body; throws TemplateError listing every problem. */
export function parseTemplate(path: string, frontmatter: Record<string, unknown>, body: string): ArtifactTemplate {
  const problems: string[] = [];
  const baseName = path.split("/").pop()!.replace(/\.md$/, "");
  const rawFields = frontmatter.fields ?? [];
  const tabs = asStrings(frontmatter.tabs);
  const fields: TemplateField[] = [];
  const seen = new Set<string>();

  if (!Array.isArray(rawFields)) problems.push("fields must be a list");

  for (const [i, raw] of (Array.isArray(rawFields) ? rawFields : []).entries()) {
    if (typeof raw !== "object" || raw === null) {
      problems.push(`field ${i + 1} is not a mapping`);
      continue;
    }
    const f = raw as Record<string, unknown>;
    const key = asString(f.key);
    const type = (asString(f.type) || "text") as FieldType;
    const where = key ? `field "${key}"` : `field ${i + 1}`;

    if (!KEY.test(key)) problems.push(`${where}: key must be letters, digits or _`);
    else if (RESERVED.has(key)) problems.push(`${where}: "${key}" is reserved`);
    else if (seen.has(key)) problems.push(`${where}: key used twice`);
    seen.add(key);

    if (!FIELD_TYPES.includes(type)) problems.push(`${where}: type must be one of ${FIELD_TYPES.join(", ")}`);

    const options = asStrings(f.options);
    if ((type === "select" || type === "checks") && options.length === 0) problems.push(`${where}: needs options`);

    const tab = asString(f.tab) || tabs[0] || "Main";
    if (!tabs.includes(tab)) tabs.push(tab);

    let def: FormValue;
    if (type === "checks") def = f.default === undefined ? [] : asStrings(f.default);
    else if (type === "lines") def = asStrings(f.default).join("\n");
    else if (type === "file") def = "";
    else def = asString(f.default);
    if (type === "select" && def === "" && options.length) def = options[0];

    const max = f.max === undefined ? DEFAULT_FILE_MAX : Number(f.max);
    if (type === "file" && !(Number.isInteger(max) && max > 0)) problems.push(`${where}: max must be a whole number above 0`);

    const required = f.required === true;
    fields.push({ key, label: asString(f.label) || key, type, tab, hint: asString(f.hint), default: def, options, required, max });
  }

  for (const f of fields.filter((x) => x.type === "file")) {
    for (const suffix of FILE_KEYS) {
      if (seen.has(f.key + suffix)) problems.push(`field "${f.key + suffix}": the file field "${f.key}" uses this name`);
    }
  }

  if (!body.trim()) problems.push("the note has no prompt below its frontmatter");
  if (problems.length) throw new TemplateError(path, problems);

  const titleField = fields.find((f) => f.key === "title") ? "{{title}}" : "";
  return {
    path,
    name: asString(frontmatter.name) || baseName,
    description: asString(frontmatter.description),
    tabs: tabs.length ? tabs : ["Main"],
    fields,
    artifactName: asString(frontmatter["artifact-name"]) || titleField || baseName,
    system: asString(frontmatter.system),
    body,
  };
}

export function defaultValues(template: ArtifactTemplate): FormValues {
  const values: FormValues = {};
  for (const f of template.fields) values[f.key] = Array.isArray(f.default) ? [...f.default] : f.default;
  return values;
}

/** Labels of the required fields left empty. */
export function missingFields(template: ArtifactTemplate, values: FormValues): string[] {
  return template.fields
    .filter((f) => f.required)
    .filter((f) => {
      const value = values[f.key];
      return Array.isArray(value) ? value.length === 0 : !String(value ?? "").trim();
    })
    .map((f) => f.label);
}

export function sameValues(a: FormValues, b: FormValues): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Names a file field adds to the view besides its key (the text). */
const FILE_KEYS = ["_name", "_cut", "_length"];

/** The files as the saved prompt shows them: a placeholder instead of the text. */
export function placeholderTexts(files: FileTexts): FileTexts {
  const out: FileTexts = {};
  for (const [key, file] of Object.entries(files)) {
    out[key] = { ...file, text: `[text of ${file.name}: ${file.text.length.toLocaleString("en")} characters]` };
  }
  return out;
}

/** The Mustache view: lines and checks become lists, a file its text plus key_name, key_cut and key_length. */
export function promptView(template: ArtifactTemplate, values: FormValues, custom: CustomRow[], today: string, files: FileTexts = {}): Record<string, unknown> {
  const view: Record<string, unknown> = { today };
  for (const f of template.fields) {
    const value = values[f.key] ?? f.default;
    if (f.type === "file") {
      const file = files[f.key];
      view[f.key] = file?.text ?? "";
      view[f.key + "_name"] = file?.name ?? "";
      view[f.key + "_cut"] = file ? file.length > file.text.length : false;
      view[f.key + "_length"] = file ? file.length.toLocaleString("en") : "";
    } else if (f.type === "lines") {
      view[f.key] = asString(value).split("\n").map((x) => x.trim()).filter(Boolean);
    } else if (f.type === "checks") {
      view[f.key] = asStrings(value);
    } else {
      view[f.key] = asString(value).trim();
    }
  }
  view.custom = custom.filter((row) => row.name.trim() || row.value.trim()).map((row) => ({
    name: row.name.trim() || "Note",
    value: row.value.trim(),
  }));
  return view;
}

/** Renders without HTML escaping (the result is a prompt, not a page) and folds runs of blank lines. */
export function renderText(text: string, view: Record<string, unknown>): string {
  const out = Mustache.render(text, view, {}, { escape: (value: unknown) => String(value) });
  return out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

export function renderPrompt(template: ArtifactTemplate, values: FormValues, custom: CustomRow[], today: string, files: FileTexts = {}): string {
  return renderText(template.body, promptView(template, values, custom, today, files));
}

export function renderArtifactName(template: ArtifactTemplate, values: FormValues, today: string): string {
  const name = renderText(template.artifactName, promptView(template, values, [], today)).trim();
  return name || template.name;
}
