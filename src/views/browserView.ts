// The side pane: the artifacts, or the templates to manage.
import { debounce, ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type { ArtifactMeta } from "../core/artifact";
import { jobLine, type JobStatus } from "../core/jobs";
import type { ArtifactTemplate } from "../core/template";
import type { Job } from "../jobs";
import type ArtifactsPlugin from "../main";
import { JobModal } from "../ui/jobModal";

export const BROWSER_VIEW = "artifacts-browser";

type Mode = "artifacts" | "templates";

interface TemplateRow {
  path: string;
  name: string;
  detail: string;
  /** Missing when the note is not a valid template. */
  template?: ArtifactTemplate;
}

export class BrowserView extends ItemView {
  private mode: Mode = "artifacts";
  private filters: Record<Mode, string> = { artifacts: "", templates: "" };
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
      const pending = [...plugin.jobs.jobs.values()].filter((j) => j.record.kind === "generate").reverse();
      this.list<Job | ArtifactMeta>(
        [...pending, ...plugin.store.listArtifacts()],
        (a) => ("record" in a ? a.record.title : `${a.name} ${a.template}`),
        "None yet",
        (list, row) => ("record" in row ? this.jobItem(list, row) : this.artifactItem(list, row)),
      );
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

  /** A clickable row with a name, a line under it and icon buttons. */
  private item(list: HTMLElement, name: string, detail: string, onClick: () => void, buttons: [string, string, () => void][]): HTMLElement {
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
        run();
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
    this.item(list, meta.name, details.join(" · "), () => void this.plugin.openArtifact(meta.path), [
      ["pencil", "Rename", () => void this.plugin.renameArtifact(meta)],
      ["trash-2", "Delete", () => void this.plugin.deleteArtifact(meta)],
    ]);
  }

  private jobText({ record, startedAt, content }: Job): string {
    return jobLine(record.status, (Date.now() - startedAt) / 1000, content.length, record.error);
  }

  /** A generation that has no artifact yet. */
  private jobItem(list: HTMLElement, job: Job) {
    const { jobs } = this.plugin;
    const { id, title, status } = job.record;
    const running = status === "running";
    const buttons: [string, string, () => void][] = running
      ? [["x", "Cancel", () => void jobs.cancel(id)]]
      : [
          ["rotate-ccw", "Retry", () => void jobs.retry(id)],
          ["x", "Dismiss", () => void jobs.dismiss(id)],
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
