// A form over a template note: its details, its fields and its prompt.
import { Menu, Modal, setIcon, stringifyYaml, type TFile } from "obsidian";
import { FIELD_TYPES, parseTemplate, pipelineNameProblem, TemplateError } from "../core/template";
import type ArtifactsPlugin from "../main";
import { splitNote } from "../store";
import { askText, confirm } from "./pickers";
import { errorMessage } from "./progress";

/** Frontmatter as read: keys the form doesn't know are kept. */
type Props = Record<string, unknown>;

const TABS = ["Template", "Fields", "Pipeline", "Prompt"];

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
  private fieldTab = "";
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
    this.pipelinePanel(panels[2]);
    const body = this.textarea(panels[3], "Prompt", this.body, (v) => (this.body = v));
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

  /** The form's tabs: props.tabs plus any tab a field uses, as parseTemplate reads them. */
  private fieldTabs(): string[] {
    const raw = this.props.tabs;
    const tabs = (Array.isArray(raw) ? raw : raw === undefined || raw === null || raw === "" ? [] : [raw])
      .map((t) => String(t))
      .filter(Boolean);
    for (const field of this.fields) {
      const tab = text(field.tab) || tabs[0] || "Main";
      if (!tabs.includes(tab)) tabs.push(tab);
    }
    return tabs.length ? tabs : ["Main"];
  }

  private fieldList(panel: HTMLElement) {
    const tabs = this.fieldTabs();
    if (!tabs.includes(this.fieldTab)) this.fieldTab = tabs[0];
    const tabOf = (field: Props) => text(field.tab) || tabs[0];

    const tabBar = panel.createDiv("artifacts-tabs");
    const panels = tabs.map(() => panel.createDiv("artifacts-panel"));
    const buttons: HTMLButtonElement[] = [];
    const show = () => {
      panels.forEach((p, i) => p.toggleClass("is-active", tabs[i] === this.fieldTab));
      buttons.forEach((b, i) => b.toggleClass("is-active", tabs[i] === this.fieldTab));
    };
    tabs.forEach((tab, i) => {
      const button = tabBar.createEl("button", { cls: "artifacts-tab", text: tab });
      button.addEventListener("click", () => {
        this.fieldTab = tab;
        show();
      });
      const rename = button.createEl("span", { cls: "artifacts-tab-icon", attr: { "aria-label": `Rename ${tab}` } });
      setIcon(rename, "pencil");
      rename.addEventListener("click", (e) => { e.stopPropagation(); void this.renameTab(tab); });
      const remove = button.createEl("span", { cls: "artifacts-tab-icon", attr: { "aria-label": `Remove ${tab}` } });
      setIcon(remove, "x");
      remove.addEventListener("click", (e) => { e.stopPropagation(); this.removeTab(tab); });
      buttons.push(button);
    });
    tabBar.createEl("button", { cls: "artifacts-tab", text: "+ Tab" }).addEventListener("click", () => void this.addTab());
    tabs.forEach((tab, i) => {
      this.fields.forEach((field, j) => {
        if (tabOf(field) !== tab) return;
        // up and down go past the neighbours shown in this tab
        const near = (step: number) => {
          let k = j + step;
          while (this.fields[k] && tabOf(this.fields[k]) !== tab) k += step;
          return this.fields[k] ? k : -1;
        };
        this.fieldRow(panels[i], field, j, near(-1), near(1));
      });
      panels[i].createEl("button", { cls: "artifacts-add", text: "+ Field" }).addEventListener("click", () => {
        const field: Props = { key: `field${this.fields.length + 1}`, tab };
        this.props.fields = [...this.fields, field];
        this.opened.add(field);
        this.render();
      });
    });
    show();
  }

  private async addTab() {
    const name = await askText(this.app, "New tab", "", "Add");
    if (!name) return;
    if (this.fieldTabs().includes(name)) {
      this.fail(`Tab "${name}" already exists`);
      return;
    }
    set(this.props, "tabs", [...this.fieldTabs(), name]);
    this.fieldTab = name;
    this.render();
  }

  private async renameTab(tab: string) {
    const name = await askText(this.app, "Rename tab", tab, "Rename");
    if (!name || name === tab) return;
    if (this.fieldTabs().includes(name)) {
      this.fail(`Tab "${name}" already exists`);
      return;
    }
    // the whole list, as a tab may only be named by its fields; those without one follow the first
    set(this.props, "tabs", this.fieldTabs().map((t) => (t === tab ? name : t)));
    for (const field of this.fields) if (text(field.tab) === tab) set(field, "tab", name);
    if (this.fieldTab === tab) this.fieldTab = name;
    this.render();
  }

  private removeTab(tab: string) {
    const tabs = this.fieldTabs();
    if (this.fields.some((f) => (text(f.tab) || tabs[0]) === tab)) {
      this.fail(`Tab "${tab}" still has fields; move them to another tab first`);
      return;
    }
    set(this.props, "tabs", tabs.filter((t) => t !== tab));
    if (this.fieldTab === tab) this.fieldTab = "";
    this.render();
  }

  private fieldRow(panel: HTMLElement, field: Props, i: number, up: number, down: number) {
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
    button("arrow-up", "Move up", up, up < 0);
    button("arrow-down", "Move down", down, down < 0);
    button("trash-2", "Remove", -1);
    const toTab = summary.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Move to tab" } });
    setIcon(toTab, "folder-input");
    toTab.addEventListener("click", (event) => {
      event.preventDefault();
      const menu = new Menu();
      for (const tab of this.fieldTabs()) {
        menu.addItem((item) =>
          item.setTitle(tab).onClick(() => {
            set(field, "tab", tab);
            this.render();
          }),
        );
      }
      menu.showAtMouseEvent(event);
    });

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
    this.input(grid, "Hint", text(field.hint), (v) => set(field, "hint", v));
    if (type === "file") {
      this.input(grid, "Characters kept", text(field.max), (v) => set(field, "max", /^\d+$/.test(v) ? Number(v) : v), "200000");
    } else {
      if (type === "select" || type === "checks") {
        const options: unknown[] = Array.isArray(field.options) ? field.options : [];
        const mapped = options.some((o) => typeof o === "object" && o !== null);
        const names = options.map((o) => (typeof o === "object" && o !== null ? text((o as Props).name) : String(o)));
        const box = this.textarea(grid, mapped ? "Options (edit in the note)" : "Options", names.join("\n"), (v) => set(field, "options", lines(v)), "One per line");
        // one name per line can't hold the options' text and when, so typing here would drop them
        box.readOnly = mapped;
        if (mapped) box.title = "These options have a text or a condition: use Open note to edit them";
      }
      if (type === "checks" || type === "lines") this.textarea(grid, "Default", text(field.default), (v) => set(field, "default", lines(v)), "One per line");
      else this.textarea(grid, "Default", text(field.default), (v) => set(field, "default", v));
    }
    const check = row.createEl("label", { cls: "artifacts-check" });
    const required = check.createEl("input", { type: "checkbox" });
    required.checked = field.required === true;
    required.addEventListener("change", () => set(field, "required", required.checked));
    check.createSpan({ text: "Required" });
  }

  /** The pipeline steps as the form edits them: mappings with name and prompt. */
  private pipelineSteps(): Props[] {
    const raw = this.props.pipeline;
    return Array.isArray(raw) ? (raw.filter((s) => typeof s === "object" && s !== null) as Props[]) : [];
  }

  /** The Pipeline tab: which pipeline this template uses; the step editor when it is custom. */
  private pipelinePanel(panel: HTMLElement) {
    const settings = this.plugin.settings;
    const raw = this.props.pipeline;
    const select = this.wrap(panel, "Pipeline").createEl("select", { cls: "dropdown" });
    const option = (value: string, label: string) => select.createEl("option", { text: label, value });
    option("default", settings.defaultPipeline ? `Default (${settings.defaultPipeline})` : "Default (No pipeline)");
    option("none", "No pipeline");
    for (const p of settings.pipelines) option(p.name, p.name);
    option("custom", "Custom (this template only)");
    if (typeof raw === "string" && raw && !["none", "default"].includes(raw) && !settings.pipelines.some((p) => p.name === raw)) {
      option(raw, `${raw} (not in the settings)`);
    }
    select.value = Array.isArray(raw) ? "custom" : raw === undefined || raw === null || raw === "" ? "default" : String(raw);
    select.addEventListener("change", () => {
      if (select.value === "custom") {
        if (!Array.isArray(this.props.pipeline)) this.props.pipeline = [];
      } else set(this.props, "pipeline", select.value);
      this.render();
    });
    if (select.value !== "custom") return;

    const steps = this.pipelineSteps();
    steps.forEach((step, i) => this.pipelineRow(panel, step, i));
    panel.createEl("button", { cls: "artifacts-add", text: "+ Step" }).addEventListener("click", () => {
      const step: Props = { name: "", prompt: "" };
      set(this.props, "pipeline", [...steps, step]);
      this.opened.add(step);
      this.render();
    });
    panel.createEl("button", { cls: "artifacts-add", text: "Save as reusable pipeline" }).addEventListener("click", () => void this.savePipeline());
  }

  /** Copies this template's own steps into the settings' pipeline list, keeping the template custom. */
  private async savePipeline() {
    const steps = this.pipelineSteps().map((s) => ({ name: text(s.name).trim(), prompt: text(s.prompt).trim(), ...(s.html === true ? { html: true } : {}) }));
    if (steps.length < 2 || steps.some((s) => !s.name || !s.prompt)) {
      this.fail("A reusable pipeline needs at least 2 steps, each with a name and a prompt");
      return;
    }
    const name = await askText(this.app, "Save pipeline as", "", "Save");
    if (!name) return;
    const settings = this.plugin.settings;
    const problem = pipelineNameProblem(name, []);
    if (problem) {
      this.fail(problem);
      return;
    }
    const existing = settings.pipelines.find((p) => p.name === name);
    if (existing) {
      if (!(await confirm(this.app, `Replace the saved pipeline "${name}"?`, "Replace"))) return;
      existing.steps = steps;
    } else settings.pipelines.push({ name, steps });
    await this.plugin.saveSettings();
  }

  private pipelineRow(panel: HTMLElement, step: Props, i: number) {
    const steps = this.pipelineSteps();
    const row = panel.createEl("details", { cls: "artifacts-row" });
    row.open = this.opened.has(step);
    row.addEventListener("toggle", () => (row.open ? this.opened.add(step) : this.opened.delete(step)));

    const summary = row.createEl("summary");
    const title = summary.createSpan();
    const retitle = () => title.setText(text(step.name) || `Step ${i + 1}`);
    retitle();
    const move = (to: number) => {
      const list = [...steps];
      list.splice(i, 1);
      if (to >= 0) list.splice(to, 0, step);
      set(this.props, "pipeline", list);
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
    button("arrow-down", "Move down", i + 1, i === steps.length - 1);
    button("trash-2", "Remove", -1);

    const grid = row.createDiv("artifacts-row-grid");
    this.input(grid, "Name", text(step.name), (v) => {
      set(step, "name", v);
      retitle();
    });
    this.textarea(grid, "Prompt", text(step.prompt), (v) => set(step, "prompt", v));
    const check = row.createEl("label", { cls: "artifacts-check" });
    const html = check.createEl("input", { type: "checkbox" });
    html.checked = step.html === true;
    html.addEventListener("change", () => set(step, "html", html.checked));
    check.createSpan({ text: "Produces HTML (gets the page instructions)" });
  }

  private fail(message: string) {
    this.errorEl.setText(message);
    this.errorEl.show();
  }

  private async save() {
    const content = this.compose();
    try {
      parseTemplate(this.file.path, this.props, this.body, this.plugin.settings);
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
