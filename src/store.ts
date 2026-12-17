// Templates and artifacts as files in the vault.
import { type App, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, TFile, TFolder } from "obsidian";
import { type ArtifactMeta, type ArtifactVersion, nextVersion, readVersions, safeName, uniqueName, versionFile } from "./core/artifact";
import { type PageState, parseState, stateText } from "./core/pageState";
import { type ArtifactTemplate, type FormValues, parseTemplate, TemplateError } from "./core/template";
import type { ArtifactsSettings } from "./settings";
import explorerTemplate from "../templates/Interactive explorer.md";
import paperRoadmapTemplate from "../templates/Paper roadmap.md";
import studyRoadmapTemplate from "../templates/Study roadmap.md";

/** The templates shipped with the plugin, by file name. */
export const DEFAULT_TEMPLATES: Record<string, string> = {
  "Interactive explorer": explorerTemplate,
  "Study roadmap": studyRoadmapTemplate,
  "Paper roadmap": paperRoadmapTemplate,
};
const STARTER = "Interactive explorer";

export interface TemplateListing {
  templates: ArtifactTemplate[];
  /** Notes in the templates folder that are not valid templates. */
  broken: TemplateError[];
}

export interface NewArtifact {
  name: string;
  template: string;
  source: string;
  html: string;
  request: string;
  values?: FormValues;
  prompt?: string;
  connection?: string;
  model?: string;
  seconds?: number;
}

function filesUnder(folder: TFolder | null): TFile[] {
  const out: TFile[] = [];
  const walk = (f: TFolder) => {
    for (const child of f.children) {
      if (child instanceof TFolder) walk(child);
      else if (child instanceof TFile) out.push(child);
    }
  };
  if (folder) walk(folder);
  return out;
}

export function splitNote(text: string): { frontmatter: Record<string, unknown>; body: string } {
  const info = getFrontMatterInfo(text);
  const frontmatter = info.exists ? (parseYaml(info.frontmatter) ?? {}) : {};
  return { frontmatter, body: text.slice(info.contentStart) };
}

export class Store {
  constructor(private app: App, private settings: () => ArtifactsSettings) {}

  get artifactsFolder(): string {
    return normalizePath(this.settings().artifactsFolder || "Artifacts");
  }

  get templatesFolder(): string {
    return normalizePath(this.settings().templatesFolder || "Artifacts/Templates");
  }

  private async ensureFolder(path: string): Promise<void> {
    const parts = normalizePath(path).split("/");
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join("/");
      if (!this.app.vault.getAbstractFileByPath(sub)) await this.app.vault.createFolder(sub);
    }
  }

  // Templates

  templateFiles(): TFile[] {
    return filesUnder(this.app.vault.getFolderByPath(this.templatesFolder))
      .filter((f) => f.extension === "md")
      .sort((a, b) => a.basename.localeCompare(b.basename));
  }

  async listTemplates(): Promise<TemplateListing> {
    const listing: TemplateListing = { templates: [], broken: [] };
    for (const file of this.templateFiles()) {
      try {
        const { frontmatter, body } = splitNote(await this.app.vault.cachedRead(file));
        listing.templates.push(parseTemplate(file.path, frontmatter, body));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        listing.broken.push(error instanceof TemplateError ? error : new TemplateError(file.path, [`YAML: ${message}`]));
      }
    }
    return listing;
  }

  private templatePath(name: string): string {
    return `${this.templatesFolder}/${name}.md`;
  }

  /** A new template to edit: a copy of the starter under a free name. */
  async newTemplate(name = "New template"): Promise<TFile> {
    await this.ensureFolder(this.templatesFolder);
    return this.copyTemplate(DEFAULT_TEMPLATES[STARTER], this.templatesFolder, name);
  }

  /** A copy beside the original, named after it. */
  async duplicateTemplate(file: TFile): Promise<TFile> {
    return this.copyTemplate(await this.app.vault.read(file), file.parent?.path ?? this.templatesFolder, `${file.basename} copy`);
  }

  private async copyTemplate(text: string, folder: string, name: string): Promise<TFile> {
    const path = (n: string) => `${folder}/${n}.md`;
    const free = uniqueName(name, (n) => !!this.app.vault.getAbstractFileByPath(path(n)));
    const info = getFrontMatterInfo(text);
    const frontmatter = info.frontmatter.replace(/^name:.*$/m, () => `name: ${JSON.stringify(free)}`);
    return this.app.vault.create(path(free), text.slice(0, info.from) + frontmatter + text.slice(info.to));
  }

  /** Writes the shipped templates whose file is missing; returns the names written. */
  async addDefaultTemplates(): Promise<string[]> {
    await this.ensureFolder(this.templatesFolder);
    const added: string[] = [];
    for (const [name, text] of Object.entries(DEFAULT_TEMPLATES)) {
      if (this.app.vault.getAbstractFileByPath(this.templatePath(name))) continue;
      await this.app.vault.create(this.templatePath(name), text);
      added.push(name);
    }
    return added;
  }

  /** Puts the shipped templates in place the first time the plugin runs. */
  async ensureTemplates(): Promise<void> {
    if (!this.app.vault.getFolderByPath(this.templatesFolder)) await this.addDefaultTemplates();
  }

  // Artifacts

  private metaFrom(file: TFile): ArtifactMeta | null {
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || fm.artifact === undefined) return null;
    return {
      path: file.path,
      folder: file.parent?.path ?? "",
      name: file.basename,
      template: String(fm.template ?? ""),
      source: String(fm.source ?? ""),
      created: String(fm.created ?? ""),
      versions: readVersions(fm.versions),
    };
  }

  listArtifacts(): ArtifactMeta[] {
    const templates = this.templatesFolder + "/";
    return filesUnder(this.app.vault.getFolderByPath(this.artifactsFolder))
      .filter((f) => f.extension === "md" && !f.path.startsWith(templates))
      .map((f) => this.metaFrom(f))
      .filter((m): m is ArtifactMeta => m !== null && m.versions.length > 0)
      .sort((a, b) => lastChange(b).localeCompare(lastChange(a)));
  }

  getArtifact(path: string): ArtifactMeta | null {
    const file = this.app.vault.getFileByPath(path);
    return file ? this.metaFrom(file) : null;
  }

  async readVersion(meta: ArtifactMeta, version: ArtifactVersion): Promise<string> {
    const path = `${meta.folder}/${version.file}`;
    const file = this.app.vault.getFileByPath(path);
    if (!file) throw new Error(`${path} is missing`);
    return this.app.vault.read(file);
  }

  /** null when the artifact has no folder of its own. */
  statePath(meta: ArtifactMeta): string | null {
    return meta.folder === this.artifactsFolder ? null : `${meta.folder}/state.json`;
  }

  async readState(meta: ArtifactMeta): Promise<PageState> {
    const path = this.statePath(meta);
    if (!path || !(await this.app.vault.adapter.exists(path))) return {};
    try {
      return parseState(await this.app.vault.adapter.read(path));
    } catch (error) {
      throw new Error(`state.json: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async writeState(meta: ArtifactMeta, items: PageState): Promise<void> {
    const path = this.statePath(meta);
    if (path) await this.app.vault.adapter.write(path, stateText(items));
  }

  async clearState(meta: ArtifactMeta): Promise<void> {
    const path = this.statePath(meta);
    const file = path ? this.app.vault.getFileByPath(path) : null;
    if (file) await this.app.fileManager.trashFile(file);
  }

  /** The files the artifact owns, besides the versions and the note. */
  extraFiles(meta: ArtifactMeta): string[] {
    const state = this.statePath(meta);
    return state ? [state] : [];
  }

  async createArtifact(spec: NewArtifact): Promise<TFile> {
    await this.ensureFolder(this.artifactsFolder);
    const name = uniqueName(spec.name, (n) => !!this.app.vault.getAbstractFileByPath(`${this.artifactsFolder}/${n}`));
    const folder = `${this.artifactsFolder}/${name}`;
    await this.app.vault.createFolder(folder);
    await this.app.vault.create(`${folder}/${versionFile(1)}`, spec.html);

    const now = new Date().toISOString();
    const version: ArtifactVersion = { version: 1, file: versionFile(1), created: now, request: spec.request };
    if (spec.connection) version.connection = spec.connection;
    if (spec.model) version.model = spec.model;
    if (spec.seconds !== undefined) version.seconds = Math.round(spec.seconds);

    const frontmatter: Record<string, unknown> = { artifact: 1, template: spec.template, source: spec.source, created: now, versions: [version] };
    if (spec.values) frontmatter.values = spec.values;
    const body = spec.prompt ? `\n## Prompt\n\n\`\`\`\`text\n${spec.prompt.trim()}\n\`\`\`\`\n` : "";
    return this.app.vault.create(`${folder}/${name}.md`, `---\n${stringifyYaml(frontmatter)}---\n${body}`);
  }

  /** Renames the note, and its folder when that carries the same name; returns the note's new path. */
  async renameArtifact(meta: ArtifactMeta, name: string): Promise<string> {
    const note = this.app.vault.getFileByPath(meta.path);
    if (!note) throw new Error(`${meta.path} is missing`);
    const next = safeName(name);
    if (next === meta.name) return meta.path;
    const folder = note.parent;
    const whole = folder && folder.path !== this.artifactsFolder && folder.name === meta.name;
    const folderPath = whole ? normalizePath(`${folder.parent?.path ?? ""}/${next}`) : meta.folder;
    const path = normalizePath(`${meta.folder}/${next}.md`);
    // both checked first, so a taken name doesn't leave the note renamed and the folder not
    for (const target of whole ? [folderPath, path] : [path]) {
      if (this.app.vault.getAbstractFileByPath(target)) throw new Error(`${target} already exists`);
    }
    await this.app.fileManager.renameFile(note, path);
    if (whole) await this.app.fileManager.renameFile(folder, folderPath);
    return note.path;
  }

  /** Trashes the artifact's folder, or only its own files when the folder holds others too. */
  async deleteArtifact(meta: ArtifactMeta): Promise<void> {
    const own = new Set([meta.path, ...meta.versions.map((v) => `${meta.folder}/${v.file}`), ...this.extraFiles(meta)]);
    const folder = this.app.vault.getFolderByPath(meta.folder);
    const whole = folder && meta.folder !== this.artifactsFolder && folder.children.every((c) => own.has(c.path));
    const targets = whole ? [folder] : [...own].map((path) => this.app.vault.getFileByPath(path));
    for (const target of targets) if (target) await this.app.fileManager.trashFile(target);
  }

  async addVersion(meta: ArtifactMeta, html: string, info: Omit<ArtifactVersion, "version" | "file" | "created">): Promise<ArtifactVersion> {
    const note = this.app.vault.getFileByPath(meta.path);
    if (!note) throw new Error(`${meta.path} is missing`);
    const number = nextVersion(meta.versions);
    const version: ArtifactVersion = { version: number, file: versionFile(number), created: new Date().toISOString(), ...info };
    if (version.seconds !== undefined) version.seconds = Math.round(version.seconds);
    await this.app.vault.create(`${meta.folder}/${version.file}`, html);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      fm.versions = [...readVersions(fm.versions), version];
    });
    return version;
  }
}

function lastChange(meta: ArtifactMeta): string {
  return meta.versions[meta.versions.length - 1]?.created ?? meta.created;
}
