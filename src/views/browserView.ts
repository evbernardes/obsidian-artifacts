// The side pane: the artifacts in their folders, or the templates to manage.
import { debounce, ItemView, Menu, setIcon, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { type ArtifactMeta, safeName } from "../core/artifact";
import { jobLine, type JobStatus } from "../core/jobs";
import type { ArtifactTemplate } from "../core/template";
import type { Job } from "../jobs";
import type ArtifactsPlugin from "../main";
import { JobModal } from "../ui/jobModal";
import { askText, confirm } from "../ui/pickers";
import { errorMessage } from "../ui/progress";

export const BROWSER_VIEW = "artifacts-browser";

type Mode = "artifacts" | "templates";

interface TemplateRow {
  path: string;
  name: string;
  detail: string;
  /** Missing when the note is not a valid template. */
  template?: ArtifactTemplate;
}

/** One folder in the artifacts tree. */
interface FolderNode {
  name: string;
  /** The group path, "" for the root; the collapse key. */
  path: string;
  folders: Map<string, FolderNode>;
  items: ArtifactMeta[];
}

/** A folder name from the user, cleaned segment by segment; "a/b" nests. */
function cleanGroup(name: string): string {
  return name
    .split("/")
    .map((part) => safeName(part))
    .filter(Boolean)
    .join("/");
}

export class BrowserView extends ItemView {
  private mode: Mode = "artifacts";
  private filters: Record<Mode, string> = { artifacts: "", templates: "" };
  /** The collapsed folders, by vault path; kept in the view state. */
  private collapsed = new Set<string>();
  /** Each job's status at the last render, and the lines of the rows showing one. */
  private jobStatuses = new Map<string, JobStatus>();
  private jobLines = new Map<string, HTMLElement>();

  constructor(leaf: WorkspaceLeaf, private plugin: ArtifactsPlugin) {
    super(leaf);
  }

  getViewType() {
    return BROWSER_VIEW;
  }

  getDisplayText() {
    return "Artifacts";
  }

  getIcon() {
    return "layout-template";
  }

  getState() {
    return { mode: this.mode, collapsed: [...this.collapsed] };
  }

  async setState(state: { mode?: Mode; collapsed?: string[] }, result: ViewStateResult) {
    if (state.mode) this.mode = state.mode;
    if (Array.isArray(state.collapsed)) this.collapsed = new Set(state.collapsed);
    await super.setState(state, result);
    await this.render();
  }

  async onOpen() {
    this.contentEl.addClass("artifacts-browser");
    const refresh = debounce(() => void this.render(), 300, true);
    this.registerEvent(this.app.metadataCache.on("changed", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.vault.on("rename", refresh));
    this.registerEvent(this.app.vault.on("create", refresh));
    this.registerEvent(
      this.plugin.jobs.on("change", (job) => {
        // progress only moves the row's line; anything else redraws the list
        if (!job || this.jobStatuses.get(job.record.id) !== job.record.status) refresh();
        else this.jobLines.get(job.record.id)?.setText(this.jobText(job));
      }),
    );
    this.registerInterval(
      window.setInterval(() => {
        for (const [id, line] of this.jobLines) {
          const job = this.plugin.jobs.jobs.get(id);
          if (job) line.setText(this.jobText(job));
        }
      }, 1000),
    );
    await this.render();
  }

  async show(mode: Mode) {
    this.mode = mode;
    await this.render();
  }

  async render() {
    const { contentEl, plugin } = this;
    const templates = this.mode === "templates" ? await plugin.store.listTemplates() : null;
    const scroll = contentEl.scrollTop;
    contentEl.empty();
    this.jobLines.clear();
    this.jobStatuses = new Map([...plugin.jobs.jobs].map(([id, job]) => [id, job.record.status]));

    const toggle = contentEl.createDiv("artifacts-segmented artifacts-modes");
    for (const [mode, label] of [["artifacts", "Artifacts"], ["templates", "Templates"]] as const) {
      const b = toggle.createEl("button", { text: label, cls: mode === this.mode ? "is-active" : "" });
      b.addEventListener("click", () => void this.show(mode));
    }

    const actions = contentEl.createDiv("artifacts-actions");
    const action = (icon: string, label: string, onClick: () => void) => {
      const b = actions.createEl("button", { attr: { "aria-label": label } });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text: label });
      b.addEventListener("click", onClick);
    };

    if (!templates) {
      action("plus", "New", () => void plugin.createFromTemplate());
      action("download", "Import", () => void plugin.importArtifact());
      action("message-square", "Chat", () => void plugin.chatArtifact());
      action("folder-plus", "New folder", () => void this.newGroup());
      const pending = [...plugin.jobs.jobs.values()].filter((j) => j.record.kind !== "chat").reverse();
      this.artifactsList(pending, plugin.store.listArtifacts());
      contentEl.scrollTop = scroll;
      return;
    }

    action("plus", "New template", () => void plugin.newTemplate());
    const rows: TemplateRow[] = [
      ...templates.templates.map((t) => ({ path: t.path, name: t.name, detail: t.description, template: t })),
      ...templates.broken.map((b) => ({ path: b.path, name: b.path.split("/").pop()!.replace(/\.md$/, ""), detail: b.problems.join("; ") })),
    ].sort((a, b) => a.name.localeCompare(b.name));
    this.list(rows, (r) => `${r.name} ${r.detail}`, `None in ${plugin.store.templatesFolder}`, (list, row) => this.templateItem(list, row));
    contentEl.scrollTop = scroll;
  }

  /** The filter box and the rows it lets through. */
  private list<T>(items: T[], text: (item: T) => string, empty: string, add: (list: HTMLElement, item: T) => void) {
    const search = this.contentEl.createEl("input", { type: "search", cls: "artifacts-search", attr: { placeholder: "Filter" } });
    search.value = this.filters[this.mode];
    const list = this.contentEl.createDiv("artifacts-list");
    const fill = () => {
      list.empty();
      const words = this.filters[this.mode].toLowerCase().split(/\s+/).filter(Boolean);
      const shown = items.filter((item) => words.every((w) => text(item).toLowerCase().includes(w)));
      for (const item of shown) add(list, item);
      if (!shown.length) list.createDiv({ cls: "artifacts-muted", text: items.length ? "No match" : empty });
    };
    search.addEventListener("input", () => {
      this.filters[this.mode] = search.value;
      fill();
    });
    fill();
  }

  /** The filter box and the artifacts tree it lets through; pending jobs stay on top. */
  private artifactsList(jobs: Job[], artifacts: ArtifactMeta[]) {
    const search = this.contentEl.createEl("input", { type: "search", cls: "artifacts-search", attr: { placeholder: "Filter" } });
    search.value = this.filters.artifacts;
    const list = this.contentEl.createDiv("artifacts-list");
    // dropping an artifact row on the list background moves it to the root
    list.addEventListener("dragover", (e) => {
      if (!e.dataTransfer?.types.includes("text/plain") || (e.target as HTMLElement).closest(".artifacts-folder-head")) return;
      e.preventDefault();
      list.addClass("is-drop-target");
    });
    list.addEventListener("dragleave", () => list.removeClass("is-drop-target"));
    list.addEventListener("drop", (e) => {
      list.removeClass("is-drop-target");
      if ((e.target as HTMLElement).closest(".artifacts-folder-head")) return;
      e.preventDefault();
      void this.dropOnGroup(e, null);
    });
    const fill = () => {
      list.empty();
      const words = this.filters.artifacts.toLowerCase().split(/\s+/).filter(Boolean);
      const matches = (a: ArtifactMeta) => words.every((w) => `${a.name} ${a.template}`.toLowerCase().includes(w));
      for (const job of jobs) if (words.every((w) => job.record.title.toLowerCase().includes(w))) this.jobItem(list, job);
      this.treeRows(list, this.tree(artifacts), words, matches, () => fill());
      if (!list.children.length) {
        list.createDiv({ cls: "artifacts-muted", text: jobs.length + artifacts.length ? "No match" : "None yet" });
      }
    };
    search.addEventListener("input", () => {
      this.filters.artifacts = search.value;
      fill();
    });
    fill();
  }

  /** Groups the artifacts by their `group` note key; the settings' folders show even while empty. */
  private tree(artifacts: ArtifactMeta[]): FolderNode {
    const root: FolderNode = { name: "", path: "", folders: new Map(), items: [] };
    const add = (path: string, meta?: ArtifactMeta) => {
      let node = root;
      for (const part of path ? path.split("/") : []) {
        let child = node.folders.get(part);
        if (!child) {
          child = { name: part, path: node.path ? `${node.path}/${part}` : part, folders: new Map(), items: [] };
          node.folders.set(part, child);
        }
        node = child;
      }
      if (meta) node.items.push(meta);
    };
    for (const group of this.plugin.settings.groups) add(group);
    for (const meta of artifacts) add(meta.group ?? "", meta);
    return root;
  }

  /** Draws one tree level: folders first, then the artifacts, like the file explorer. */
  private treeRows(parent: HTMLElement, node: FolderNode, words: string[], matches: (a: ArtifactMeta) => boolean, refill: () => void) {
    const filtering = words.length > 0;
    const hasMatch = (n: FolderNode): boolean => n.items.some(matches) || [...n.folders.values()].some(hasMatch);
    for (const folder of [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      if (filtering && !hasMatch(folder)) continue;
      const open = filtering || !this.collapsed.has(folder.path);
      const el = parent.createDiv("artifacts-folder");
      el.toggleClass("is-collapsed", !open);
      const head = el.createDiv("artifacts-folder-head");
      const chevron = head.createSpan({ cls: "artifacts-chevron" });
      setIcon(chevron, open ? "chevron-down" : "chevron-right");
      const icon = head.createSpan({ cls: "artifacts-folder-icon" });
      setIcon(icon, "folder");
      head.createSpan({ text: folder.name });
      head.addEventListener("click", () => {
        if (this.collapsed.has(folder.path)) this.collapsed.delete(folder.path);
        else this.collapsed.add(folder.path);
        this.app.workspace.requestSaveLayout();
        refill();
      });
      head.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this.folderMenu(e, folder.path);
      });
      head.addEventListener("dragover", (e) => {
        if (!e.dataTransfer?.types.includes("text/plain")) return;
        e.preventDefault();
        e.stopPropagation();
        head.addClass("is-drop-target");
      });
      head.addEventListener("dragleave", () => head.removeClass("is-drop-target"));
      head.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        head.removeClass("is-drop-target");
        void this.dropOnGroup(e, folder.path);
      });
      const children = el.createDiv("artifacts-folder-children");
      children.toggle(open);
      this.treeRows(children, folder, words, matches, refill);
    }
    for (const meta of node.items) {
      if (filtering && !matches(meta)) continue;
      this.artifactItem(parent, meta);
    }
  }

  /** Moves a dragged artifact row into a folder, or to the root with null. */
  private async dropOnGroup(event: DragEvent, group: string | null) {
    const path = event.dataTransfer?.getData("text/plain");
    if (!path) return;
    const meta = this.plugin.store.getArtifact(path);
    if (meta) await this.setGroup(meta, group);
  }

  private async setGroup(meta: ArtifactMeta, group: string | null) {
    if ((meta.group ?? "") === (group ?? "")) return;
    try {
      await this.plugin.store.setGroup(meta, group);
    } catch (error) {
      this.plugin.notify(`Moving ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  /** The folder's right-click menu. */
  private folderMenu(event: MouseEvent, path: string) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("Rename folder").setIcon("pencil").onClick(() => void this.renameGroup(path)));
    menu.addItem((item) => item.setTitle("Delete folder").setIcon("trash-2").onClick(() => void this.deleteGroup(path)));
    menu.showAtMouseEvent(event);
  }

  /** Adds a folder path to the settings, with its parents, and redraws; `meta` moves into it. */
  private async newGroup(meta?: ArtifactMeta) {
    const name = await askText(this.plugin.app, "New folder", "", "Create");
    if (name === null) return;
    const path = cleanGroup(name);
    if (!path) return;
    const groups = this.plugin.settings.groups;
    if (!groups.includes(path)) {
      groups.push(path);
      this.addGroupAncestors(groups, path);
      await this.plugin.saveSettings();
    }
    this.collapsed.delete(path);
    if (meta) await this.setGroup(meta, path);
    await this.render();
  }

  /** Renames a folder: the note keys and the settings' paths that start with it follow. */
  private async renameGroup(path: string) {
    const name = await askText(this.plugin.app, `Rename "${path}"`, path, "Rename");
    if (name === null) return;
    const next = cleanGroup(name);
    if (!next || next === path) return;
    try {
      for (const meta of this.plugin.store.listArtifacts()) {
        const g = meta.group ?? "";
        if (g === path || g.startsWith(`${path}/`)) await this.plugin.store.setGroup(meta, next + g.slice(path.length));
      }
      const groups = this.plugin.settings.groups.map((g) => (g === path || g.startsWith(`${path}/`) ? next + g.slice(path.length) : g));
      this.addGroupAncestors(groups, next);
      this.plugin.settings.groups = [...new Set(groups)].sort();
      await this.plugin.saveSettings();
      this.collapsed = new Set([...this.collapsed].map((g) => (g === path || g.startsWith(`${path}/`) ? next + g.slice(path.length) : g)));
      await this.render();
    } catch (error) {
      this.plugin.notify(`Renaming ${path} failed: ${errorMessage(error)}`);
    }
  }

  /** Deletes a folder with the folders in it: their artifacts move to the root. */
  private async deleteGroup(path: string) {
    const inside = (g: string) => g === path || g.startsWith(`${path}/`);
    const nested = this.plugin.settings.groups.some((g) => g !== path && inside(g)) ? " and the folders in it" : "";
    if (!(await confirm(this.plugin.app, `Delete the folder "${path}"${nested}? The artifacts move to the root.`, "Delete"))) return;
    try {
      for (const meta of this.plugin.store.listArtifacts()) if (inside(meta.group ?? "")) await this.plugin.store.setGroup(meta, null);
      this.plugin.settings.groups = this.plugin.settings.groups.filter((g) => !inside(g));
      await this.plugin.saveSettings();
      this.collapsed = new Set([...this.collapsed].filter((g) => !inside(g)));
      await this.render();
    } catch (error) {
      this.plugin.notify(`Deleting ${path} failed: ${errorMessage(error)}`);
    }
  }

  /** Pushes the parent paths of a group into the list, so nested folders show. */
  private addGroupAncestors(groups: string[], path: string) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join("/");
      if (!groups.includes(parent)) groups.push(parent);
    }
  }

  /** A clickable row with a name, a line under it and icon buttons. */
  private item(list: HTMLElement, name: string, detail: string, onClick: () => void, buttons: [string, string, (event: MouseEvent) => void][]): HTMLElement {
    const item = list.createDiv("artifacts-item");
    const text = item.createDiv("artifacts-item-text");
    text.createDiv({ cls: "artifacts-item-name", text: name });
    if (detail) text.createDiv({ cls: "artifacts-item-meta", text: detail });
    item.addEventListener("click", onClick);
    for (const [icon, label, run] of buttons) {
      const b = item.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
      setIcon(b, icon);
      b.addEventListener("click", (event) => {
        event.stopPropagation();
        run(event);
      });
    }
    return item;
  }

  private artifactItem(list: HTMLElement, meta: ArtifactMeta) {
    const last = meta.versions[meta.versions.length - 1];
    const details = [`v${last.version}`, (last.created || meta.created).slice(0, 10)];
    if (meta.template) details.unshift(meta.template);
    const job = this.plugin.jobs.byTarget(meta.path);
    if (job) details.push(job.record.status === "running" ? "replying" : "reply failed");
    if (meta.shared) details.push("shared");
    const item = this.item(list, meta.name, details.join(" · "), () => void this.plugin.openArtifact(meta.path), [
      ["folder-input", "Move to folder", (event) => this.moveMenu(event, meta)],
      ["pencil", "Rename", () => void this.plugin.renameArtifact(meta)],
      ["trash-2", "Delete", () => void this.plugin.deleteArtifact(meta)],
    ]);
    item.draggable = true;
    item.addEventListener("dragstart", (e) => {
      e.dataTransfer?.setData("text/plain", meta.path);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
  }

  /** The artifact row's "Move to folder" menu: the root, every folder, or a new one. */
  private moveMenu(event: MouseEvent, meta: ArtifactMeta) {
    const menu = new Menu();
    menu.addItem((item) => item.setTitle("Root").setIcon("folder").onClick(() => void this.setGroup(meta, null)));
    for (const group of [...this.plugin.settings.groups].sort()) {
      menu.addItem((item) => item.setTitle(group).setIcon("folder").onClick(() => void this.setGroup(meta, group)));
    }
    menu.addSeparator();
    menu.addItem((item) => item.setTitle("New folder…").setIcon("folder-plus").onClick(() => void this.newGroup(meta)));
    menu.showAtMouseEvent(event);
  }

  private jobText({ record, startedAt, content }: Job): string {
    return jobLine(record.status, (Date.now() - startedAt) / 1000, content.length, record.error);
  }

  /** A job with no artifact of its own to show it: a generation or a summary. */
  private jobItem(list: HTMLElement, job: Job) {
    const { jobs } = this.plugin;
    const { id, title, status } = job.record;
    const running = status === "running";
    const buttons: [string, string, () => void][] = running
      ? [["x", "Cancel", () => void jobs.drop(id)]]
      : [
          ["rotate-ccw", "Retry", () => void jobs.retry(id)],
          ["x", "Dismiss", () => void jobs.drop(id)],
        ];
    const item = this.item(list, title, this.jobText(job), () => new JobModal(this.plugin, id).open(), buttons);
    item.addClass(running ? "is-pending" : "is-broken");
    const line = item.querySelector<HTMLElement>(".artifacts-item-meta");
    if (running && line) this.jobLines.set(id, line);
  }

  private templateItem(list: HTMLElement, row: TemplateRow) {
    const file = this.app.vault.getFileByPath(row.path);
    if (!file) return;
    const buttons: [string, string, () => void][] = [
      ["copy", "Duplicate", () => void this.plugin.duplicateTemplate(file)],
      ["trash-2", "Delete", () => void this.plugin.deleteTemplate(file)],
    ];
    const template = row.template;
    if (template) buttons.unshift(["plus", "New artifact", () => void this.plugin.generate(template)]);
    const item = this.item(list, row.name, row.detail, () => void this.plugin.editTemplate(file), buttons);
    if (!template) item.addClass("is-broken");
  }
}
