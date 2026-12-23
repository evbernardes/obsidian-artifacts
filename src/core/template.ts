// Prompt templates: a Markdown note whose frontmatter declares the form
// fields and whose body is the prompt, written with Mustache tags.
import Mustache from "mustache";
import { safeName } from "./artifact";

export const FIELD_TYPES = ["text", "textarea", "select", "checks", "lines", "file"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Characters of a file kept in the prompt unless the field sets max. */
export const DEFAULT_FILE_MAX = 200000;

/** A choice of a `select` or `checks` field: a plain name, or a mapping with prompt text and a condition. */
export interface TemplateOption {
  name: string;
  /** Prompt text contributed when the option is selected or checked. */
  text: string;
  /** Another option of this field or another field's key; the option counts only while it holds. */
  when: string;
}

export interface TemplateField {
  key: string;
  label: string;
  type: FieldType;
  tab: string;
  hint: string;
  default: string | string[];
  options: TemplateOption[];
  required: boolean;
  /** file fields: characters kept. */
  max: number;
}

/** One step of a build pipeline as saved: no file name yet, it is derived. */
export interface PipelineStepText {
  name: string;
  prompt: string;
  /** The step may produce the HTML page: it gets the generation instructions instead of the plain-Markdown pipeline ones. */
  html?: boolean;
}

/** One step of a build pipeline: a model call with its own prompt, whose reply is kept in a step file. */
export interface PipelineStep extends PipelineStepText {
  file: string;
}

/** Where named pipelines come from: the plugin's settings. */
export interface PipelineSource {
  pipelines: { name: string; steps: PipelineStepText[] }[];
  /** The pipeline used when a template does not choose one; "" for none. */
  defaultPipeline: string;
}

const NO_PIPELINES: PipelineSource = { pipelines: [], defaultPipeline: "" };

/** The step's file name: step-<n>-<slug>.md, slug from the name. */
export function stepFileName(i: number, name: string): string {
  const slug = safeName(name).toLowerCase().replace(/\s+/g, "-");
  return `step-${i + 1}-${slug}.md`;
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
  /** Resolved build steps; absent means a single generate request. */
  pipeline?: PipelineStep[];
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

/** Options as written: plain names, or mappings with name, text and when. */
function asOptions(value: unknown): TemplateOption[] {
  if (value === undefined || value === null || value === "") return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map((entry) => {
    if (typeof entry === "object" && entry !== null) {
      const o = entry as Record<string, unknown>;
      return { name: asString(o.name), text: asString(o.text), when: asString(o.when) };
    }
    return { name: asString(entry), text: "", when: "" };
  });
}

/** A list of steps as mappings with name and prompt; file names derived, problems appended. */
function parseSteps(raw: unknown, label: string, problems: string[]): PipelineStep[] | null {
  if (!Array.isArray(raw)) {
    problems.push(`${label} must be a list of steps`);
    return null;
  }
  if (raw.length < 2) {
    problems.push(`${label} needs at least 2 steps`);
    return null;
  }
  const steps: PipelineStep[] = [];
  for (const [i, entry] of raw.entries()) {
    if (typeof entry !== "object" || entry === null) {
      problems.push(`${label} step ${i + 1} is not a mapping`);
      continue;
    }
    const s = entry as Record<string, unknown>;
    const name = asString(s.name).trim();
    const prompt = asString(s.prompt).trim();
    if (!name) problems.push(`${label} step ${i + 1}: name is empty`);
    if (!prompt) problems.push(`${label} step ${i + 1}: prompt is empty`);
    steps.push({ name, prompt, file: stepFileName(i, name || `step${i + 1}`), ...(s.html === true ? { html: true } : {}) });
  }
  return steps;
}

/**
 * The template's `pipeline` value resolved to steps: absent or "default" means the default
 * pipeline of the source, if it has one, "none" no pipeline, any other string a named pipeline from the
 * source, and a list the template's own steps. Null when there is no pipeline.
 */
function resolvePipeline(raw: unknown, source: PipelineSource, problems: string[]): PipelineStep[] | null {
  const byName = (name: string, what: string): PipelineStep[] | null => {
    const def = source.pipelines.find((p) => p.name === name);
    if (!def) {
      problems.push(`${what} is not among the pipelines in the settings`);
      return null;
    }
    return parseSteps(def.steps, `pipeline "${name}"`, problems);
  };
  if (raw === undefined || raw === null || raw === "") {
    return source.defaultPipeline ? byName(source.defaultPipeline, "the default pipeline") : null;
  }
  if (typeof raw === "string") {
    const name = raw.trim();
    if (name === "none") return null;
    if (name === "default") return resolvePipeline("", source, problems);
    return byName(name, `pipeline "${name}"`);
  }
  return parseSteps(raw, "pipeline", problems);
}

/** Values of a template's pipeline choice that are not names. */
const PIPELINE_CHOICES = ["none", "default", "custom"];

/** Why a saved pipeline can't have this name; "" when it can. */
export function pipelineNameProblem(name: string, others: string[]): string {
  if (!name) return "A pipeline needs a name";
  if (PIPELINE_CHOICES.includes(name)) return `"${name}" is reserved`;
  return others.includes(name) ? `A pipeline named "${name}" already exists` : "";
}

/** Whether every step of a saved pipeline can run. */
export function pipelineReady(steps: PipelineStepText[]): boolean {
  const problems: string[] = [];
  parseSteps(steps, "", problems);
  return !problems.length;
}

/** A template from its frontmatter and body; throws TemplateError listing every problem. */
export function parseTemplate(path: string, frontmatter: Record<string, unknown>, body: string, source: PipelineSource = NO_PIPELINES): ArtifactTemplate {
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

    const options = asOptions(f.options);
    if ((type === "select" || type === "checks") && options.length === 0) problems.push(`${where}: needs options`);

    const tab = asString(f.tab) || tabs[0] || "Main";
    if (!tabs.includes(tab)) tabs.push(tab);

    let def: FormValue;
    if (type === "checks") def = f.default === undefined ? [] : asStrings(f.default);
    else if (type === "lines") def = asStrings(f.default).join("\n");
    else if (type === "file") def = "";
    else def = asString(f.default);
    if (type === "select" && def === "" && options.length) def = options[0].name;

    const max = f.max === undefined ? DEFAULT_FILE_MAX : Number(f.max);
    if (type === "file" && !(Number.isInteger(max) && max > 0)) problems.push(`${where}: max must be a whole number above 0`);

    const required = f.required === true;
    fields.push({ key, label: asString(f.label) || key, type, tab, hint: asString(f.hint), default: def, options, required, max });
  }

  for (const f of fields) {
    for (const o of f.options) {
      if (!o.when) continue;
      const sibling = f.options.some((x) => x.name === o.when);
      const other = fields.some((x) => x !== f && x.key === o.when);
      if (!sibling && !other) problems.push(`field "${f.key}": option "${o.name}": when must name an option of the field or another field's key`);
    }
  }

  for (const f of fields.filter((x) => x.type === "file")) {
    for (const suffix of FILE_KEYS) {
      if (seen.has(f.key + suffix)) problems.push(`field "${f.key + suffix}": the file field "${f.key}" uses this name`);
    }
  }

  const pipeline = resolvePipeline(frontmatter.pipeline, source, problems);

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
    ...(pipeline ? { pipeline } : {}),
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

/** Whether an option's when condition holds: a sibling option checked, or another field filled. */
export function optionActive(template: ArtifactTemplate, field: TemplateField, option: TemplateOption, values: FormValues): boolean {
  if (!option.when) return true;
  const sibling = field.options.find((o) => o.name === option.when);
  if (sibling) {
    const value = values[field.key] ?? field.default;
    return field.type === "select" ? asString(value).trim() === sibling.name : asStrings(value).includes(sibling.name);
  }
  const other = template.fields.find((f) => f.key === option.when);
  if (!other) return true;
  const value = values[other.key] ?? other.default;
  return Array.isArray(value) ? value.length > 0 : asString(value).trim() !== "";
}

/** The Mustache view: lines and checks become lists, a chosen option with text adds key_text or key_texts, a file its text plus key_name, key_cut and key_length. */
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
      const checked = asStrings(value).filter((name) => {
        const option = f.options.find((o) => o.name === name);
        return !option || optionActive(template, f, option, values);
      });
      view[f.key] = checked;
      view[f.key + "_texts"] = checked.map((name) => f.options.find((o) => o.name === name)?.text ?? "").filter((t) => t);
    } else if (f.type === "select") {
      const name = asString(value).trim();
      const option = f.options.find((o) => o.name === name);
      const active = !option || optionActive(template, f, option, values);
      view[f.key] = active ? name : "";
      view[f.key + "_text"] = active && option ? option.text : "";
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
