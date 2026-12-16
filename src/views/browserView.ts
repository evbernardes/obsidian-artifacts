// The side pane: actions, a card per template, and the artifacts.
import { debounce, ItemView, setIcon, type WorkspaceLeaf } from "obsidian";
import type { ArtifactTemplate } from "../core/template";
import type ArtifactsPlugin from "../main";

export const BROWSER_VIEW = "artifacts-browser";

export class BrowserView extends ItemView {
  private filter = "";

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
    await this.render();
  }

  async render() {
    const { contentEl, plugin } = this;
    const listing = await plugin.store.listTemplates();
    const scroll = contentEl.scrollTop;
    contentEl.empty();

    const actions = contentEl.createDiv("artifacts-actions");
    const action = (icon: string, label: string, onClick: () => void) => {
      const b = actions.createEl("button", { attr: { "aria-label": label } });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text: label });
      b.addEventListener("click", onClick);
    };
    action("plus", "New", () => void plugin.createFromTemplate());
    action("download", "Import", () => void plugin.importArtifact());
    action("pencil", "Templates", () => void plugin.editTemplates());
    action("message-square", "Update", () => void plugin.updateArtifact());

    contentEl.createDiv({ cls: "artifacts-section", text: "Templates" });
    const cards = contentEl.createDiv("artifacts-cards");
    for (const template of listing.templates) this.card(cards, template);
    for (const broken of listing.broken) {
      const card = cards.createDiv("artifacts-card is-broken");
      card.createDiv({ cls: "artifacts-card-title", text: broken.path.split("/").pop()!.replace(/\.md$/, "") });
      card.createDiv({ cls: "artifacts-card-desc", text: broken.problems.join("; ") });
      card.title = broken.message;
      card.addEventListener("click", () => void this.app.workspace.openLinkText(broken.path, ""));
    }
    if (!listing.templates.length && !listing.broken.length) {
      cards.createDiv({ cls: "artifacts-muted", text: `None in ${plugin.store.templatesFolder}` });
    }

    const artifacts = plugin.store.listArtifacts();
    const head = contentEl.createDiv("artifacts-section");
    head.createSpan({ text: "Artifacts" });
    const search = contentEl.createEl("input", { type: "search", cls: "artifacts-search", attr: { placeholder: "Filter" } });
    search.value = this.filter;
    const list = contentEl.createDiv("artifacts-list");
    const fill = () => {
      list.empty();
      const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = artifacts.filter((a) => words.every((w) => `${a.name} ${a.template}`.toLowerCase().includes(w)));
      for (const meta of shown) {
        const last = meta.versions[meta.versions.length - 1];
        const item = list.createDiv("artifacts-item");
        item.createDiv({ cls: "artifacts-item-name", text: meta.name });
        const details = [`v${last.version}`, (last.created || meta.created).slice(0, 10)];
        if (meta.template) details.unshift(meta.template);
        item.createDiv({ cls: "artifacts-item-meta", text: details.join(" · ") });
        item.addEventListener("click", () => void plugin.openArtifact(meta.path));
      }
      if (!shown.length) list.createDiv({ cls: "artifacts-muted", text: artifacts.length ? "No match" : "None yet" });
    };
    search.addEventListener("input", () => {
      this.filter = search.value;
      fill();
    });
    fill();
    contentEl.scrollTop = scroll;
  }

  private card(parent: HTMLElement, template: ArtifactTemplate) {
    const card = parent.createDiv("artifacts-card");
    card.createDiv({ cls: "artifacts-card-title", text: template.name });
    if (template.description) card.createDiv({ cls: "artifacts-card-desc", text: template.description });
    card.addEventListener("click", () => void this.plugin.generate(template));
  }
}
