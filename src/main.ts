import { Notice, Platform, Plugin, TFile } from "obsidian";
import { type ArtifactMeta, headOf } from "./core/artifact";
import type { Connection, Http } from "./core/connection";
import { migrateSettings } from "./core/migrate";
import type { ArtifactTemplate } from "./core/template";
import { platformHttp } from "./http";
import { JobManager } from "./jobs";
import { type ArtifactsSettings, DEFAULT_SETTINGS, DEFAULT_GENERATION_PROMPT, OLD_GENERATION_PROMPTS } from "./settings";
import { Sharing } from "./share";
import { Store } from "./store";
import { type FormState, TemplateFormModal } from "./ui/form";
import { ImportModal } from "./ui/import";
import { JobModal } from "./ui/jobModal";
import { askText, confirm, pick } from "./ui/pickers";
import { preflight } from "./ui/preflight";
import { errorMessage } from "./ui/progress";
import { ArtifactsSettingTab } from "./ui/settingsTab";
import { TemplateEditorModal } from "./ui/templateEditor";
import { ARTIFACT_VIEW, ArtifactView } from "./views/artifactView";
import { BROWSER_VIEW, BrowserView } from "./views/browserView";

export default class ArtifactsPlugin extends Plugin {
  declare settings: ArtifactsSettings;
  store!: Store;
  jobs!: JobManager;
  /** Missing on mobile. */
  sharing?: Sharing;
  /** Names of the job windows now open. */
  readonly jobWindows = new Set<string>();
  /** What was typed in each template's form, kept for this session. */
  private forms = new Map<string, FormState>();
  /** The artifact view focused last, for Chat from the side pane. */
  private lastArtifact = "";

  async onload() {
    await this.loadSettings();
    this.store = new Store(this.app, () => this.settings);
    this.jobs = new JobManager(this);
    if (Platform.isDesktopApp) this.sharing = new Sharing(this);
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.jobs.renamed(oldPath, file.path)));

    this.registerView(BROWSER_VIEW, (leaf) => new BrowserView(leaf, this));
    this.registerView(ARTIFACT_VIEW, (leaf) => new ArtifactView(leaf, this));
    this.addRibbonIcon("layout-template", "Artifacts", () => void this.openBrowser());
    this.addSettingTab(new ArtifactsSettingTab(this.app, this));

    this.addCommand({ id: "open-browser", name: "Open artifact browser", callback: () => void this.openBrowser() });
    this.addCommand({ id: "new", name: "New artifact from template", callback: () => void this.createFromTemplate() });
    this.addCommand({ id: "import", name: "Import artifact", callback: () => void this.importArtifact() });
    this.addCommand({ id: "edit-templates", name: "Edit templates", callback: () => void this.showTemplates() });
    this.addCommand({ id: "update", name: "Chat about artifact", callback: () => void this.chatArtifact() });
    this.addCommand({
      id: "open-current",
      name: "Open this note's artifact",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const meta = file ? this.store.getArtifact(file.path) : null;
        if (!meta) return false;
        if (!checking) void this.openArtifact(meta.path);
        return true;
      },
    });

    this.openLinksAsArtifacts();

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf?.view instanceof ArtifactView) this.lastArtifact = leaf.view.getState().path;
      }),
    );

    this.app.workspace.onLayoutReady(() => {
      this.store.ensureTemplates().catch((error) => this.notify(`Could not add the default template: ${errorMessage(error)}`));
      this.jobs.load().catch((error) => this.notify(`Could not read the unfinished jobs: ${errorMessage(error)}`));
      if (this.sharing?.settings.enabled) void this.sharing.start();
    });
  }

  onunload() {
    this.jobs?.abortAll();
    void this.sharing?.stop();
  }

  async loadSettings() {
    const raw: Record<string, unknown> = (await this.loadData()) ?? {};
    const { settings, notes } = migrateSettings(raw);
    this.settings = Object.assign({}, DEFAULT_SETTINGS, settings);
    if (settings !== raw) await this.saveMigrated(notes);
    if (OLD_GENERATION_PROMPTS.includes(this.settings.generationPrompt)) {
      this.settings.generationPrompt = DEFAULT_GENERATION_PROMPT;
      await this.saveSettings();
    }
  }

  /** Keeps a copy of data.json as it was before writing the migrated settings. */
  private async saveMigrated(notes: string[]) {
    const data = `${this.manifest.dir}/data.json`;
    const backup = `${data}.bak-${new Date().toISOString().slice(0, 10)}`;
    const { adapter } = this.app.vault;
    if ((await adapter.exists(data)) && !(await adapter.exists(backup))) await adapter.copy(data, backup);
    await this.saveSettings();
    for (const note of notes) this.notify(note.replace("<backup>", backup));
  }

  async saveSettings() {
    this.refreshChats();
    await this.saveData(this.settings);
  }

  /** Open chats show the connections as they are now. */
  refreshChats() {
    for (const leaf of this.app.workspace.getLeavesOfType(ARTIFACT_VIEW)) {
      if (leaf.view instanceof ArtifactView) leaf.view.renderPickers();
    }
  }

  notify(message: string) {
    new Notice(message, 8000);
  }

  http(): Http {
    return platformHttp();
  }

  defaultConnection(): Connection | undefined {
    const all = this.settings.connections;
    return all.find((c) => c.id === this.settings.defaultConnection) ?? all[0];
  }

  apiKey(conn: Connection): string {
    return conn.apiKeySecret ? (this.app.secretStorage.getSecret(conn.apiKeySecret) ?? "") : "";
  }

  openSettings() {
    const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
    setting?.open();
    setting?.openTabById(this.manifest.id);
  }

  async openBrowser() {
    const existing = this.app.workspace.getLeavesOfType(BROWSER_VIEW)[0];
    const leaf = existing ?? this.app.workspace.getLeftLeaf(false);
    if (!leaf) return;
    if (!existing) await leaf.setViewState({ type: BROWSER_VIEW, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** Links to an artifact's note open the artifact. Every link in Obsidian, in any view, goes through openLinkText. */
  private openLinksAsArtifacts() {
    const { workspace, metadataCache } = this.app;
    const original = workspace.openLinkText;
    const patched: typeof original = async (linktext, sourcePath, ...rest) => {
      // a link to a heading or block is about the note's text
      const note = linktext.includes("#") ? null : metadataCache.getFirstLinkpathDest(linktext, sourcePath);
      const meta = note && this.store.getArtifact(note.path);
      if (meta?.versions.length) await this.openArtifact(meta.path);
      else await original.call(workspace, linktext, sourcePath, ...rest);
    };
    workspace.openLinkText = patched;
    this.register(() => {
      if (workspace.openLinkText === patched) workspace.openLinkText = original;
    });
  }

  async openArtifact(path: string, chat = false, version = 0) {
    const existing = this.app.workspace.getLeavesOfType(ARTIFACT_VIEW).find((l) => (l.view as ArtifactView).getState().path === path);
    const leaf = existing ?? this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: ARTIFACT_VIEW, active: true, state: { path, chat, version } });
    await this.app.workspace.revealLeaf(leaf);
  }

  private async pickTemplate(): Promise<ArtifactTemplate | null> {
    const { templates, broken } = await this.store.listTemplates();
    if (broken.length) this.notify(`Template problems: ${broken.map((b) => b.message).join("\n")}`);
    if (!templates.length) {
      this.notify(`No templates in ${this.store.templatesFolder}`);
      return null;
    }
    return pick(this.app, templates, (t) => t.name, "Template");
  }

  async createFromTemplate() {
    const template = await this.pickTemplate();
    if (template) await this.generate(template);
  }

  /** Form, connection check, then the generation starts as a job. */
  async generate(template: ArtifactTemplate) {
    const state = this.forms.get(template.path) ?? TemplateFormModal.initialState(template);
    this.forms.set(template.path, state);
    const form = await new TemplateFormModal(this.app, template, state).ask();
    if (!form) return;

    const ready = await preflight(this);
    if (!ready) return;
    const system = template.system || this.settings.generationPrompt;

    if (template.pipeline) {
      // A pipeline build: create the artifact shell now, the steps fill it in.
      const shell = await this.store.beginArtifact({
        name: form.name,
        template: template.name,
        source: "template",
        request: `Generated from ${template.name}`,
        values: form.values,
        prompt: form.savedPrompt,
      });
      const job = await this.jobs.start(
        {
          kind: "generate",
          title: form.name,
          connectionId: ready.connection.id,
          messages: [
            { role: "system", content: system },
            { role: "user", content: form.prompt },
          ],
          create: {
            name: form.name,
            template: template.name,
            source: "template",
            request: `Generated from ${template.name}`,
            values: form.values,
            prompt: form.savedPrompt,
          },
          pipeline: {
            folder: shell.folder,
            notePath: shell.notePath,
            steps: template.pipeline,
            current: 0,
          },
        },
        ready,
      );
      new JobModal(this, job.record.id).open();
      this.forms.delete(template.path);
      return;
    }

    const job = await this.jobs.start(
      {
        kind: "generate",
        title: form.name,
        connectionId: ready.connection.id,
        messages: [
          { role: "system", content: system },
          { role: "user", content: form.prompt },
        ],
        create: {
          name: form.name,
          template: template.name,
          source: "template",
          request: `Generated from ${template.name}`,
          values: form.values,
          prompt: form.savedPrompt,
        },
      },
      ready,
    );
    new JobModal(this, job.record.id).open();
    this.forms.delete(template.path);
  }

  /** A generated artifact opens when its window is still there, else a notice waits to be clicked. */
  jobReady(name: string, path: string) {
    if (this.jobWindows.has(name)) {
      void this.openArtifact(path);
      return;
    }
    const message = createFragment((f) => {
      f.createSpan({ text: `${name} is ready` }).addEventListener("click", () => void this.openArtifact(path));
    });
    new Notice(message, 0);
  }

  /** Asks for a name and keeps a chat's summary as a custom message. */
  async keepSummary(text: string) {
    const name = await askText(this.app, "Name the custom message", text.slice(0, 80), "Save");
    if (!name) return;
    this.settings.customMessages.push({ name, text });
    await this.saveSettings();
  }

  /** The open views of an artifact move to its new version. */
  versionAdded(path: string, version: number) {
    for (const leaf of this.app.workspace.getLeavesOfType(ARTIFACT_VIEW)) {
      if (leaf.view instanceof ArtifactView) leaf.view.select(path, version);
    }
  }

  async importArtifact(target = "", base?: number) {
    const result = await new ImportModal(this, target).ask();
    if (!result) return;
    try {
      if (result.target) {
        const meta = this.store.getArtifact(result.target);
        if (!meta) throw new Error("the artifact was deleted");
        // the version shown is of the artifact the window was opened for
        const from = (result.target === target ? base : undefined) ?? headOf(meta.versions, meta.head)?.version;
        const version = await this.store.addVersion(meta, result.html, {
          request: `Imported from ${result.source}`,
          ...(from !== undefined ? { base: from } : {}),
        });
        this.versionAdded(meta.path, version.version);
        await this.openArtifact(meta.path, false, version.version);
        return;
      }
      const note = await this.store.createArtifact({
        name: result.name,
        template: "",
        source: result.source,
        html: result.html,
        request: `Imported from ${result.source}`,
      });
      await this.openArtifact(note.path);
    } catch (error) {
      this.notify(`Import failed: ${errorMessage(error)}`);
    }
  }

  /** The side pane on its Templates list. */
  async showTemplates() {
    await this.openBrowser();
    const view = this.app.workspace.getLeavesOfType(BROWSER_VIEW)[0]?.view;
    if (view instanceof BrowserView) await view.show("templates");
  }

  /** The form editor, or the note itself when the form can't show it. */
  async editTemplate(file: TFile) {
    try {
      const editor = await TemplateEditorModal.load(this, file);
      if (editor) editor.open();
      else await this.openNote(file);
    } catch (error) {
      this.notify(`Could not open the template: ${errorMessage(error)}`);
    }
  }

  async openNote(file: TFile) {
    await this.app.workspace.getLeaf("tab").openFile(file);
  }

  async newTemplate() {
    try {
      await this.editTemplate(await this.store.newTemplate());
    } catch (error) {
      this.notify(`Could not add a template: ${errorMessage(error)}`);
    }
  }

  async duplicateTemplate(file: TFile) {
    try {
      await this.store.duplicateTemplate(file);
    } catch (error) {
      this.notify(`Duplicating ${file.basename} failed: ${errorMessage(error)}`);
    }
  }

  async deleteTemplate(file: TFile) {
    if (!(await confirm(this.app, `Delete template "${file.basename}"?`, "Delete"))) return;
    try {
      await this.app.fileManager.trashFile(file);
    } catch (error) {
      this.notify(`Deleting ${file.basename} failed: ${errorMessage(error)}`);
    }
  }

  async renameArtifact(meta: ArtifactMeta) {
    const name = await askText(this.app, "Rename artifact", meta.name, "Rename");
    if (name === null) return;
    try {
      const path = await this.store.renameArtifact(meta, name);
      if (this.lastArtifact === meta.path) this.lastArtifact = path;
    } catch (error) {
      this.notify(`Renaming ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  async deleteArtifact(meta: ArtifactMeta) {
    const versions = meta.versions.length === 1 ? "1 version" : `${meta.versions.length} versions`;
    if (!(await confirm(this.app, `Delete "${meta.name}" and its ${versions}?`, "Delete"))) return;
    try {
      const open = this.app.workspace.getLeavesOfType(ARTIFACT_VIEW).filter((l) => (l.view as ArtifactView).getState().path === meta.path);
      await this.store.deleteArtifact(meta);
      await this.jobs.cancelTarget(meta.path);
      for (const leaf of open) leaf.detach();
    } catch (error) {
      this.notify(`Deleting ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  /** Opens the chat of the artifact viewed last, or of one picked from the list. */
  async chatArtifact() {
    const open = this.app.workspace.getLeavesOfType(ARTIFACT_VIEW).map((l) => (l.view as ArtifactView).getState().path);
    if (open.includes(this.lastArtifact)) {
      await this.openArtifact(this.lastArtifact, true);
      return;
    }
    const meta = await pick<ArtifactMeta>(this.app, this.store.listArtifacts(), (a) => a.name, "Artifact to chat about");
    if (meta) await this.openArtifact(meta.path, true);
  }
}
