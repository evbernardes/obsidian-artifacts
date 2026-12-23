// Templates and artifacts as files in the vault.
import { type App, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, TFile, TFolder } from "obsidian";
import { chatLog, type Draft, parseDraft, type Turn } from "./core/chat";
import { type ArtifactMeta, type ArtifactVersion, type NewArtifact, nextVersion, readVersions, safeName, uniqueName, versionFile } from "./core/artifact";
import { type PageState, parseState, stateText } from "./core/pageState";
import { parseRunRecord, type RunRecord } from "./core/pipeline";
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
        listing.templates.push(parseTemplate(file.path, frontmatter, body, this.settings()));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        listing.broken.push(error instanceof TemplateError ? error : new TemplateError(file.path, [`YAML: ${message}`]));
      }
    }
    return listing;
  }

  /** Names of the templates that pick this saved pipeline. */
  templatesUsing(pipeline: string): string[] {
    return this.templateFiles()
      .filter((f) => this.app.metadataCache.getFileCache(f)?.frontmatter?.pipeline === pipeline)
      .map((f) => f.basename);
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
    const meta: ArtifactMeta = {
      path: file.path,
      folder: file.parent?.path ?? "",
      name: file.basename,
      group: fm.group ? String(fm.group) : undefined,
      template: String(fm.template ?? ""),
      source: String(fm.source ?? ""),
      created: String(fm.created ?? ""),
      versions: readVersions(fm.versions),
      shared: fm.shared === true,
    };
    if (fm.head !== undefined && fm.head !== null && Number.isInteger(Number(fm.head))) meta.head = Number(fm.head);
    return meta;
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

  async setShared(meta: ArtifactMeta, on: boolean): Promise<void> {
    const note = this.app.vault.getFileByPath(meta.path);
    if (!note) throw new Error(`${meta.path} is missing`);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      if (on) fm.shared = true;
      else delete fm.shared;
    });
  }

  /** Moves the artifact to a folder of the side pane, or back to the root with null. */
  async setGroup(meta: ArtifactMeta, group: string | null): Promise<void> {
    const note = this.app.vault.getFileByPath(meta.path);
    if (!note) throw new Error(`${meta.path} is missing`);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      if (group) fm.group = group;
      else delete fm.group;
    });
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
    return state ? [state, ...["draft.json", "draft", "chat"].map((name) => `${meta.folder}/${name}`)] : [];
  }

  // Chat: draft.json, the page after each change in draft/, committed logs in chat/

  private chatPath(meta: ArtifactMeta, name: string): string {
    if (!this.statePath(meta)) throw new Error("Move the artifact to its own folder to chat about it");
    return `${meta.folder}/${name}`;
  }

  private async write(path: string, text: string): Promise<void> {
    const { adapter } = this.app.vault;
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
    await adapter.write(path, text);
  }

  async readDraft(meta: ArtifactMeta): Promise<Draft | null> {
    if (!this.statePath(meta)) return null;
    const path = this.chatPath(meta, "draft.json");
    if (!(await this.app.vault.adapter.exists(path))) return null;
    try {
      return parseDraft(await this.app.vault.adapter.read(path));
    } catch (error) {
      throw new Error(`draft.json: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async writeDraft(meta: ArtifactMeta, draft: Draft): Promise<void> {
    await this.write(this.chatPath(meta, "draft.json"), JSON.stringify(draft, null, 1));
  }

  /** The draft's current page: its last step, else the base version. */
  async draftPage(meta: ArtifactMeta, draft: Draft): Promise<string> {
    if (draft.steps) return this.app.vault.adapter.read(this.chatPath(meta, `draft/${draft.steps}.html`));
    const base = meta.versions.find((v) => v.version === draft.base);
    if (!base) throw new Error(`v${draft.base} is missing`);
    return this.readVersion(meta, base);
  }

  /** Writes the page as the next step, which it returns; the draft is the caller's to write. */
  async addStep(meta: ArtifactMeta, draft: Draft, html: string): Promise<number> {
    await this.write(this.chatPath(meta, `draft/${draft.steps + 1}.html`), html);
    return ++draft.steps;
  }

  /** Keeps the turns up to `turnIndex` and the steps they made. */
  async backTo(meta: ArtifactMeta, draft: Draft, turnIndex: number): Promise<Draft> {
    const turns = draft.turns.slice(0, turnIndex + 1);
    const next = { ...draft, turns, steps: turns.reduce((max, t) => Math.max(max, t.step ?? 0), 0) };
    await this.writeDraft(meta, next);
    for (let step = next.steps + 1; step <= draft.steps; step++) {
      const path = this.chatPath(meta, `draft/${step}.html`);
      if (await this.app.vault.adapter.exists(path)) await this.app.vault.adapter.remove(path);
    }
    return next;
  }

  /** The draft's page as a new version, its chat kept beside it; `drop` versions are deleted first, so the commit lands after the head. */
  async commitDraft(meta: ArtifactMeta, comment: string, drop: number[] = []): Promise<ArtifactVersion> {
    const draft = await this.readDraft(meta);
    if (!draft?.steps) throw new Error("the draft has no change to commit");
    // read first: the draft may show a version about to go
    const page = await this.draftPage(meta, draft);
    if (drop.length) meta = await this.deleteVersions(meta, drop);
    const replies = draft.turns.filter((t) => t.role === "assistant" && !t.error);
    const last = replies[replies.length - 1];
    const version = await this.addVersion(meta, page, {
      request: comment,
      base: draft.base,
      connection: last?.connection,
      model: last?.model,
      seconds: replies.reduce((sum, t) => sum + (t.seconds ?? 0), 0),
    });
    // a commit made from a pinned head moves the pin along
    if (meta.head === draft.base) await this.setHead(meta, version.version);
    await this.write(this.chatPath(meta, `chat/v${version.version}.json`), JSON.stringify(chatLog(draft), null, 1));
    await this.discardDraft(meta);
    return version;
  }

  async discardDraft(meta: ArtifactMeta): Promise<void> {
    const { adapter } = this.app.vault;
    const file = this.chatPath(meta, "draft.json");
    const folder = this.chatPath(meta, "draft");
    if (await adapter.exists(file)) await adapter.remove(file);
    if (await adapter.exists(folder)) await adapter.rmdir(folder, true);
  }

  /** The committed chats, by the version they made. */
  async chatLogs(meta: ArtifactMeta): Promise<Map<number, Turn[]>> {
    const logs = new Map<number, Turn[]>();
    const { adapter } = this.app.vault;
    if (!this.statePath(meta) || !(await adapter.exists(this.chatPath(meta, "chat")))) return logs;
    for (const path of (await adapter.list(this.chatPath(meta, "chat"))).files) {
      const version = /\/v(\d+)\.json$/.exec(path)?.[1];
      if (!version) continue;
      try {
        const turns: unknown = JSON.parse(await adapter.read(path));
        if (!Array.isArray(turns)) throw new Error("not a chat log");
        logs.set(Number(version), turns as Turn[]);
      } catch (error) {
        throw new Error(`chat/v${version}.json: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return logs;
  }

  async clearChatLogs(meta: ArtifactMeta): Promise<void> {
    const folder = this.chatPath(meta, "chat");
    if (await this.app.vault.adapter.exists(folder)) await this.app.vault.adapter.rmdir(folder, true);
  }

  /** Creates the artifact's folder and note with no versions yet; the artifact stays out of the pane until v1 lands. */
  async beginArtifact(spec: Omit<NewArtifact, "html" | "connection" | "model" | "seconds">): Promise<{ folder: string; notePath: string }> {
    await this.ensureFolder(this.artifactsFolder);
    const name = uniqueName(spec.name, (n) => !!this.app.vault.getAbstractFileByPath(`${this.artifactsFolder}/${n}`));
    const folder = `${this.artifactsFolder}/${name}`;
    await this.app.vault.createFolder(folder);

    const now = new Date().toISOString();
    const frontmatter: Record<string, unknown> = { artifact: 1, template: spec.template, source: spec.source, created: now, versions: [] };
    if (spec.values) frontmatter.values = spec.values;
    const body = spec.prompt ? `\n## Prompt\n\n\`\`\`\`text\n${spec.prompt.trim()}\n\`\`\`\`\n` : "";
    const note = await this.app.vault.create(`${folder}/${name}.md`, `---\n${stringifyYaml(frontmatter)}---\n${body}`);
    return { folder, notePath: note.path };
  }

  /** Writes v1.html and pushes the first version into the note's frontmatter. */
  async finishArtifact(folder: string, notePath: string, html: string, info: { request: string; connection?: string; model?: string; seconds?: number }): Promise<TFile> {
    const path = `${folder}/${versionFile(1)}`;
    // left by an earlier try that failed after writing it
    const left = this.app.vault.getFileByPath(path);
    if (left) await this.app.vault.modify(left, html);
    else await this.app.vault.create(path, html);
    const note = this.app.vault.getFileByPath(notePath);
    if (!note) throw new Error(`${notePath} is missing`);
    const now = new Date().toISOString();
    const version: ArtifactVersion = { version: 1, file: versionFile(1), created: now, request: info.request };
    if (info.connection) version.connection = info.connection;
    if (info.model) version.model = info.model;
    if (info.seconds !== undefined) version.seconds = Math.round(info.seconds);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      fm.versions = [version];
    });
    return note;
  }

  async createArtifact(spec: NewArtifact): Promise<TFile> {
    const { folder, notePath } = await this.beginArtifact(spec);
    return this.finishArtifact(folder, notePath, spec.html, {
      request: spec.request,
      connection: spec.connection,
      model: spec.model,
      seconds: spec.seconds,
    });
  }

  /** Trashes the folder of an artifact that never got a version. */
  async trashUnfinished(folder: string, notePath: string): Promise<void> {
    if (this.getArtifact(notePath)?.versions.length) return;
    const target = this.app.vault.getFolderByPath(folder);
    if (target) await this.app.fileManager.trashFile(target);
  }

  // Pipeline runs: .run/<jobId>/ with run.json and one file per step

  /** The hidden companion folder of a pipeline run inside the artifact's folder. */
  runDir(folder: string, jobId: string): string {
    return `${folder}/.run/${jobId}`;
  }

  async writeRunRecord(dir: string, record: RunRecord): Promise<void> {
    await this.write(`${dir}/run.json`, JSON.stringify(record, null, 1));
  }

  /** Null when the run has no record yet. */
  async readRunRecord(dir: string): Promise<RunRecord | null> {
    const path = `${dir}/run.json`;
    if (!(await this.app.vault.adapter.exists(path))) return null;
    try {
      return parseRunRecord(await this.app.vault.adapter.read(path));
    } catch (error) {
      throw new Error(`run.json: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async writeRunFile(dir: string, file: string, text: string): Promise<void> {
    await this.write(`${dir}/${file}`, text);
  }

  async readRunFile(dir: string, file: string): Promise<string> {
    return this.app.vault.adapter.read(`${dir}/${file}`);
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
    const targets = whole ? [folder] : [...own].map((path) => this.app.vault.getAbstractFileByPath(path));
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

  /** Records the version the artifact opens at; null for always the latest. */
  async setHead(meta: ArtifactMeta, version: number | null): Promise<void> {
    const note = this.app.vault.getFileByPath(meta.path);
    if (!note) throw new Error(`${meta.path} is missing`);
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      if (version === null) delete fm.head;
      else fm.head = version;
    });
  }

  /** Trashes the versions with their files, frontmatter entries and chat logs; the last version stays. Returns the meta as it now is. */
  async deleteVersions(meta: ArtifactMeta, numbers: number[]): Promise<ArtifactMeta> {
    const note = this.app.vault.getFileByPath(meta.path);
    if (!note) throw new Error(`${meta.path} is missing`);
    const kept = meta.versions.filter((v) => !numbers.includes(v.version));
    if (!kept.length) throw new Error("an artifact needs at least one version");
    for (const v of meta.versions.filter((v) => numbers.includes(v.version))) {
      const file = this.app.vault.getFileByPath(`${meta.folder}/${v.file}`);
      if (file) await this.app.fileManager.trashFile(file);
      const log = `${meta.folder}/chat/v${v.version}.json`;
      if (await this.app.vault.adapter.exists(log)) await this.app.vault.adapter.remove(log);
    }
    let head = meta.head;
    if (head !== undefined && !kept.some((v) => v.version === head)) {
      // the head was dropped: it moves to the previous remaining version, else the first one left
      const dropped = head;
      head = kept.filter((v) => v.version < dropped).pop()?.version ?? kept[0].version;
    }
    await this.app.fileManager.processFrontMatter(note, (fm) => {
      fm.versions = readVersions(fm.versions).filter((v) => !numbers.includes(v.version));
      if (meta.head !== undefined && head !== undefined) fm.head = head;
    });
    return { ...meta, versions: kept, ...(head !== undefined ? { head } : {}) };
  }
}

function lastChange(meta: ArtifactMeta): string {
  return meta.versions[meta.versions.length - 1]?.created ?? meta.created;
}
