// A form over a template note: its details, its fields and its prompt.
import { Modal, setIcon, stringifyYaml, type TFile } from "obsidian";
import { FIELD_TYPES, parseTemplate, TemplateError } from "../core/template";
import type ArtifactsPlugin from "../main";
import { splitNote } from "../store";
import { confirm } from "./pickers";
import { errorMessage } from "./progress";

/** Frontmatter as read: keys the form doesn't know are kept. */
type Props = Record<string, unknown>;

const TABS = ["Template", "Fields", "Prompt"];

function text(value: unknown): string {
  if (Array.isArray(value)) return value.join("\n");
  return value === undefined || value === null ? "" : String(value);
}

function lines(value: string): string[] {
  return value.split("\n").map((x) => x.trim()).filter(Boolean);
}

/** Sets a key, or removes it when the value is empty. */
function set(props: Props, key: string, value: unknown) {
  if (value === "" || value === false || (Array.isArray(value) && !value.length)) delete props[key];
  else props[key] = value;
}

export class TemplateEditorModal extends Modal {
  private tab = 0;
  private opened = new Set<Props>();
  private saved: string;
  private discard = false;
  private errorEl!: HTMLElement;

  private constructor(private plugin: ArtifactsPlugin, private file: TFile, private original: string, private props: Props, private body: string) {
    super(plugin.app);
    this.saved = this.compose();
  }

  /** Null when the note is too broken for a form: bad YAML, or fields that aren't a list of mappings. */
  static async load(plugin: ArtifactsPlugin, file: TFile): Promise<TemplateEditorModal | null> {
    const original = await plugin.app.vault.read(file);
    let note: ReturnType<typeof splitNote>;
    try {
      note = splitNote(original);
    } catch {
      return null;
    }
    const fields = note.frontmatter.fields ?? [];
    if (!Array.isArray(fields) || fields.some((f) => typeof f !== "object" || f === null)) return null;
    return new TemplateEditorModal(plugin, file, original, note.frontmatter, note.body);
  }

  private get fields(): Props[] {
    return (this.props.fields ?? []) as Props[];
  }

  private compose(): string {
    return `---\n${stringifyYaml(this.props)}---\n${this.body}`;
  }

  onOpen() {
    this.modalEl.addClass("artifacts-modal");
    this.setTitle(this.file.basename);
    this.render();
  }

  onClose() {
    this.contentEl.empty();
  }

  /** Closing with changes asks first. */
  close() {
    if (this.discard || this.compose() === this.saved) return super.close();
    void confirm(this.app, "Discard changes?", "Discard").then((yes) => {
      if (yes) super.close();
    });
  }

  private render() {
    const { contentEl } = this;
    const scroll = contentEl.querySelector(".artifacts-panels")?.scrollTop ?? 0;
    contentEl.empty();
    contentEl.addClass("artifacts-form");

    const tabBar = contentEl.createDiv("artifacts-tabs");
    const panelWrap = contentEl.createDiv("artifacts-panels");
    const panels = TABS.map(() => panelWrap.createDiv("artifacts-panel"));
    const buttons = TABS.map((label, i) => tabBar.createEl("button", { cls: "artifacts-tab", text: label }));
    const show = (i: number) => {
      this.tab = i;
      panels.forEach((panel, j) => panel.toggleClass("is-active", i === j));
      buttons.forEach((button, j) => button.toggleClass("is-active", i === j));
    };
    buttons.forEach((button, i) => button.addEventListener("click", () => show(i)));

    this.details(panels[0]);
    this.fieldList(panels[1]);
    const body = this.textarea(panels[2], "Prompt", this.body, (v) => (this.body = v));
    body.addClass("artifacts-body-text");
    show(this.tab);
    panelWrap.scrollTop = scroll;

    this.errorEl = contentEl.createDiv("artifacts-error");
    this.errorEl.hide();
    const footer = contentEl.createDiv("artifacts-footer");
    footer.createEl("button", { text: "Open note" }).addEventListener("click", () => {
      this.close();
      void this.plugin.openNote(this.file);
    });
    footer.createDiv("artifacts-spacer");
    footer.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    footer.createEl("button", { cls: "mod-cta", text: "Save" }).addEventListener("click", () => void this.save());
  }

  private wrap(parent: HTMLElement, label: string): HTMLElement {
    const wrap = parent.createDiv("artifacts-field");
    wrap.createEl("label", { text: label });
    return wrap;
  }

  private input(parent: HTMLElement, label: string, value: string, onInput: (v: string) => void, placeholder = ""): HTMLInputElement {
    const el = this.wrap(parent, label).createEl("input", { type: "text", attr: { placeholder } });
    el.value = value;
    el.addEventListener("input", () => onInput(el.value));
    return el;
  }

  private textarea(parent: HTMLElement, label: string, value: string, onInput: (v: string) => void, placeholder = ""): HTMLTextAreaElement {
    const el = this.wrap(parent, label).createEl("textarea", { attr: { placeholder, rows: "3" } });
    el.value = value;
    el.addEventListener("input", () => onInput(el.value));
    return el;
  }

  private details(panel: HTMLElement) {
    const { props } = this;
    this.input(panel, "Name", text(props.name), (v) => set(props, "name", v), this.file.basename);
    this.textarea(panel, "Description", text(props.description), (v) => set(props, "description", v));
    this.input(panel, "Artifact name", text(props["artifact-name"]), (v) => set(props, "artifact-name", v), "{{title}}");
    const tabs = Array.isArray(props.tabs) ? props.tabs.join(", ") : text(props.tabs);
    this.input(panel, "Tabs", tabs, (v) => set(props, "tabs", v.split(",").map((x) => x.trim()).filter(Boolean)), "Main");
    this.textarea(panel, "Instructions", text(props.system), (v) => set(props, "system", v), "From the settings");
  }

  private fieldList(panel: HTMLElement) {
    const fields = this.fields;
    fields.forEach((field, i) => this.fieldRow(panel, field, i));
    panel.createEl("button", { cls: "artifacts-add", text: "+ Field" }).addEventListener("click", () => {
      const field: Props = { key: `field${fields.length + 1}` };
      this.props.fields = [...fields, field];
      this.opened.add(field);
      this.render();
    });
  }

  private fieldRow(panel: HTMLElement, field: Props, i: number) {
    const type = text(field.type) || "text";
    const row = panel.createEl("details", { cls: "artifacts-row" });
    row.open = this.opened.has(field);
    row.addEventListener("toggle", () => (row.open ? this.opened.add(field) : this.opened.delete(field)));

    const summary = row.createEl("summary");
    const title = summary.createSpan();
    const retitle = () => title.setText(`${text(field.label) || text(field.key)} · ${text(field.type) || "text"}`);
    retitle();
    const move = (to: number) => {
      const fields = [...this.fields];
      fields.splice(i, 1);
      if (to >= 0) fields.splice(to, 0, field);
      set(this.props, "fields", fields);
      this.render();
    };
    const button = (icon: string, label: string, to: number, disabled = false) => {
      const b = summary.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
      setIcon(b, icon);
      b.disabled = disabled;
      b.addEventListener("click", (event) => {
        event.preventDefault();
        move(to);
      });
    };
    button("arrow-up", "Move up", i - 1, i === 0);
    button("arrow-down", "Move down", i + 1, i === this.fields.length - 1);
    button("trash-2", "Remove", -1);

    const grid = row.createDiv("artifacts-row-grid");
    this.input(grid, "Label", text(field.label), (v) => {
      set(field, "label", v);
      retitle();
    });
    this.input(grid, "Key", text(field.key), (v) => {
      set(field, "key", v);
      retitle();
    });
    const select = this.wrap(grid, "Type").createEl("select", { cls: "dropdown" });
    for (const option of FIELD_TYPES) select.createEl("option", { text: option, value: option });
    select.value = type;
    select.addEventListener("change", () => {
      set(field, "type", select.value === "text" ? "" : select.value);
      // a list default only makes sense for checks and lines
      const listed = select.value === "checks" || select.value === "lines";
      if (field.default !== undefined) set(field, "default", listed ? lines(text(field.default)) : text(field.default));
      this.render();
    });
    this.input(grid, "Tab", text(field.tab), (v) => set(field, "tab", v));
    this.input(grid, "Hint", text(field.hint), (v) => set(field, "hint", v));
    if (type === "file") {
      this.input(grid, "Characters kept", text(field.max), (v) => set(field, "max", /^\d+$/.test(v) ? Number(v) : v), "200000");
    } else {
      if (type === "select" || type === "checks") this.textarea(grid, "Options", (Array.isArray(field.options) ? field.options : []).map((o) => (typeof o === "object" && o !== null ? String((o as Record<string, unknown>).name ?? "") : String(o))).join("\n"), (v) => set(field, "options", lines(v)), "One per line");
      if (type === "checks" || type === "lines") this.textarea(grid, "Default", text(field.default), (v) => set(field, "default", lines(v)), "One per line");
      else this.textarea(grid, "Default", text(field.default), (v) => set(field, "default", v));
    }
    const check = row.createEl("label", { cls: "artifacts-check" });
    const required = check.createEl("input", { type: "checkbox" });
    required.checked = field.required === true;
    required.addEventListener("change", () => set(field, "required", required.checked));
    check.createSpan({ text: "Required" });
  }

  private fail(message: string) {
    this.errorEl.setText(message);
    this.errorEl.show();
  }

  private async save() {
    const content = this.compose();
    try {
      parseTemplate(this.file.path, this.props, this.body);
      if (content !== this.saved) {
        if ((await this.app.vault.read(this.file)) !== this.original) throw new Error("The note changed since it was opened");
        // a changed name renames the note too
        const name = text(this.props.name);
        if (name && name !== this.file.basename && name !== text(splitNote(this.original).frontmatter.name)) {
          const path = `${this.file.parent?.path}/${name}.md`;
          if (this.app.vault.getAbstractFileByPath(path)) throw new Error(`${path} already exists`);
          await this.app.fileManager.renameFile(this.file, path);
        }
        await this.app.vault.modify(this.file, content);
      }
      this.discard = true;
      this.close();
    } catch (error) {
      this.fail(error instanceof TemplateError ? error.problems.join("\n") : `Saving failed: ${errorMessage(error)}`);
    }
  }
}
