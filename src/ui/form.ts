// The form a template declares: one tab per tab name, a field per entry.
import { type App, Modal, Notice, setIcon, TFile } from "obsidian";
import {
  type ArtifactTemplate,
  clipText,
  type CustomRow,
  defaultValues,
  type FileTexts,
  type FormValues,
  missingFields,
  optionActive,
  placeholderTexts,
  renderArtifactName,
  renderPrompt,
  sameValues,
  type TemplateField,
} from "../core/template";
import { pick } from "./pickers";
import { errorMessage } from "./progress";
import { chooseFile, dropFiles, SOURCE_EXTENSIONS, textOf, textOfVaultFile } from "./source";

export interface FormResult {
  values: FormValues;
  custom: CustomRow[];
  /** What is sent, file texts included. */
  prompt: string;
  /** What the artifact's note keeps: file texts replaced by a placeholder. */
  savedPrompt: string;
  name: string;
}

export interface FormState {
  values: FormValues;
  custom: CustomRow[];
  /** Text read for each file field. */
  files: FileTexts;
  tab: number;
  showPrompt: boolean;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export class TemplateFormModal extends Modal {
  private resolve: (result: FormResult | null) => void = () => {};
  private done = false;
  private panels: HTMLElement[] = [];
  private tabButtons: HTMLButtonElement[] = [];
  private promptEl!: HTMLTextAreaElement;
  private panelWrap!: HTMLElement;
  private resetButton!: HTMLButtonElement;
  private promptToggle!: HTMLButtonElement;
  private customList!: HTMLElement;
  /** Re-evaluated on every changed(): option visibility and the values of hidden options. */
  private optionRefreshers: (() => boolean)[] = [];

  /** state is kept by the caller, so reopening the form shows what was typed. */
  constructor(app: App, private template: ArtifactTemplate, private state: FormState) {
    super(app);
  }

  static initialState(template: ArtifactTemplate): FormState {
    return { values: defaultValues(template), custom: [], files: {}, tab: 0, showPrompt: false };
  }

  ask(): Promise<FormResult | null> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  private finish(result: FormResult | null) {
    if (this.done) return;
    this.done = true;
    this.resolve(result);
    this.close();
  }

  onClose() {
    this.finish(null);
    this.contentEl.empty();
  }

  onOpen() {
    this.modalEl.addClass("artifacts-modal", "artifacts-form-modal");
    this.setTitle(this.template.name);
    this.render();
  }

  private render() {
    const { contentEl, template } = this;
    contentEl.empty();
    contentEl.addClass("artifacts-form");
    this.optionRefreshers = [];

    const tabBar = contentEl.createDiv("artifacts-tabs");
    if (template.tabs.length < 2) tabBar.hide();
    this.tabButtons = template.tabs.map((label, i) => {
      const button = tabBar.createEl("button", { cls: "artifacts-tab", text: label });
      button.type = "button";
      button.addEventListener("click", () => this.showTab(i));
      return button;
    });

    this.panelWrap = contentEl.createDiv("artifacts-panels");
    this.panels = template.tabs.map((tab, i) => {
      const panel = this.panelWrap.createDiv("artifacts-panel");
      for (const field of template.fields.filter((f) => f.tab === tab)) this.addField(panel, field);
      if (i === template.tabs.length - 1) this.addCustomRows(panel);
      return panel;
    });

    this.promptEl = contentEl.createEl("textarea", { cls: "artifacts-prompt-preview" });
    this.promptEl.readOnly = true;

    const footer = contentEl.createDiv("artifacts-footer");
    const cancel = footer.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.finish(null));
    this.resetButton = footer.createEl("button", { text: "Reset" });
    this.resetButton.addEventListener("click", () => {
      Object.assign(this.state, TemplateFormModal.initialState(this.template), { tab: this.state.tab, showPrompt: this.state.showPrompt });
      this.render();
    });
    footer.createDiv("artifacts-spacer");
    this.promptToggle = footer.createEl("button", { text: "Prompt" });
    this.promptToggle.addEventListener("click", () => {
      this.state.showPrompt = !this.state.showPrompt;
      this.showTab(this.state.tab);
    });
    const copy = footer.createEl("button", { text: "Copy prompt" });
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(this.prompt());
        new Notice("Prompt copied");
      } catch (error) {
        new Notice(`Copy failed: ${error instanceof Error ? error.message : error}`);
      }
    });
    const generate = footer.createEl("button", { cls: "mod-cta", text: "Generate" });
    generate.addEventListener("click", () => this.submit());

    this.showTab(Math.min(this.state.tab, template.tabs.length - 1));
    this.changed();
  }

  /** With the files' text, or with placeholders for showing and saving. */
  private prompt(full = true): string {
    const files = full ? this.state.files : placeholderTexts(this.state.files);
    return renderPrompt(this.template, this.state.values, this.state.custom, today(), files);
  }

  private submit() {
    const missing = missingFields(this.template, this.state.values);
    if (missing.length) {
      new Notice(`Empty: ${missing.join(", ")}`);
      return;
    }
    this.finish({
      values: structuredClone(this.state.values),
      custom: this.state.custom.filter((r) => r.name.trim() || r.value.trim()),
      prompt: this.prompt(),
      savedPrompt: this.prompt(false),
      name: renderArtifactName(this.template, this.state.values, today()),
    });
  }

  private changed() {
    // clearing a hidden option can hide further options, so repeat until the values stop changing
    for (let pass = 0; pass < this.template.fields.length + 1; pass++) {
      let pruned = false;
      for (const refresh of this.optionRefreshers) pruned = refresh() || pruned;
      if (!pruned) break;
    }
    const pristine = sameValues(this.state.values, defaultValues(this.template)) && this.state.custom.length === 0;
    this.resetButton.disabled = pristine;
    if (this.state.showPrompt) this.promptEl.value = this.prompt(false);
  }

  private showTab(index: number) {
    this.state.tab = index;
    const showPrompt = this.state.showPrompt;
    this.panels.forEach((panel, i) => panel.toggleClass("is-active", i === index && !showPrompt));
    this.tabButtons.forEach((button, i) => button.toggleClass("is-active", i === index && !showPrompt));
    this.panelWrap.toggleClass("is-hidden", showPrompt);
    this.promptEl.toggleClass("is-active", showPrompt);
    this.promptToggle.toggleClass("is-active", showPrompt);
    if (showPrompt) this.promptEl.value = this.prompt(false);
  }

  /** A file field: pick from the computer or the vault; shows the name and size, × clears. */
  private addFileField(wrap: HTMLElement, field: TemplateField) {
    const row = wrap.createDiv("artifacts-file-row");
    const status = row.createSpan("artifacts-file-status");
    row.createDiv("artifacts-spacer");
    const fromDisk = row.createEl("button", { text: "File…" });
    const fromVault = row.createEl("button", { text: "From vault…" });
    const clear = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Clear" } });
    setIcon(clear, "x");
    const errorEl = wrap.createDiv("artifacts-error");
    errorEl.hide();

    const show = () => {
      const file = this.state.files[field.key];
      status.toggleClass("artifacts-muted", !file);
      if (!file) status.setText(field.hint || "No file");
      else if (file.length > file.text.length) status.setText(`${file.name} · cut to ${file.text.length.toLocaleString()} of ${file.length.toLocaleString()} characters`);
      else status.setText(`${file.name} · ${file.length.toLocaleString()} characters`);
      clear.disabled = !file;
    };
    const load = async (name: string, read: () => Promise<string>) => {
      errorEl.hide();
      status.setText(`Reading ${name}…`);
      try {
        const text = (await read()).trim();
        if (!text) throw new Error("no text found (a scanned PDF has none)");
        this.state.files[field.key] = clipText(name, text, field.max);
        this.state.values[field.key] = name;
      } catch (error) {
        errorEl.setText(`${name}: ${errorMessage(error)}`);
        errorEl.show();
      }
      show();
      this.changed();
    };
    dropFiles(row, SOURCE_EXTENSIONS, {
      file: (f) => void load(f.name, async () => textOf(f.name, await f.arrayBuffer())),
      reject: (name) => {
        errorEl.setText(`${name}: not one of ${SOURCE_EXTENSIONS.join(", ")}`);
        errorEl.show();
      },
    });

    fromDisk.addEventListener("click", async () => {
      const file = await chooseFile();
      if (file) await load(file.name, async () => textOf(file.name, await file.arrayBuffer()));
    });
    fromVault.addEventListener("click", async () => {
      const files = this.app.vault.getFiles().filter((f) => SOURCE_EXTENSIONS.includes(f.extension.toLowerCase()));
      const file = await pick<TFile>(this.app, files, (f) => f.path, "File");
      if (file) await load(file.name, () => textOfVaultFile(this.app, file));
    });
    clear.addEventListener("click", () => {
      delete this.state.files[field.key];
      this.state.values[field.key] = "";
      errorEl.hide();
      show();
      this.changed();
    });
    show();
  }

  private addField(panel: HTMLElement, field: TemplateField) {
    const wrap = panel.createDiv("artifacts-field");
    const label = wrap.createEl("label", { text: field.label });
    if (field.hint) label.title = field.hint;
    const values = this.state.values;

    if (field.type === "file") {
      this.addFileField(wrap, field);
    } else if (field.type === "text" || field.type === "textarea" || field.type === "lines") {
      const control = field.type === "text" ? wrap.createEl("input", { type: "text" }) : wrap.createEl("textarea");
      if (control instanceof HTMLTextAreaElement) control.rows = field.type === "lines" ? 5 : 3;
      control.value = String(values[field.key] ?? "");
      control.placeholder = field.hint;
      control.addEventListener("input", () => {
        values[field.key] = control.value;
        this.changed();
      });
    } else if (field.type === "select") {
      const control = wrap.createEl("select", { cls: "dropdown" });
      const rows = field.options.map((option) => ({ option, el: control.createEl("option", { text: option.name, value: option.name }) }));
      control.value = String(values[field.key] ?? field.options[0]?.name ?? "");
      control.addEventListener("change", () => {
        values[field.key] = control.value;
        this.changed();
      });
      this.optionRefreshers.push(() => {
        for (const { option, el } of rows) el.hidden = !optionActive(this.template, field, option, this.state.values);
        const selected = rows.find((r) => r.option.name === String(values[field.key] ?? ""));
        if (!selected?.el.hidden) return false;
        const first = rows.find((r) => !r.el.hidden);
        values[field.key] = first ? first.option.name : "";
        control.value = String(values[field.key]);
        return true;
      });
    } else if (field.type === "checks") {
      const grid = wrap.createDiv("artifacts-check-grid");
      const rows = field.options.map((option) => {
        const row = grid.createEl("label", { cls: "artifacts-check" });
        const box = row.createEl("input", { type: "checkbox" });
        row.createSpan({ text: option.name });
        box.checked = (values[field.key] as string[] | undefined)?.includes(option.name) ?? false;
        box.addEventListener("change", () => {
          const selected = new Set((values[field.key] as string[] | undefined) ?? []);
          if (box.checked) selected.add(option.name);
          else selected.delete(option.name);
          values[field.key] = field.options.filter((o) => selected.has(o.name)).map((o) => o.name);
          this.changed();
        });
        return { option, row, box };
      });
      this.optionRefreshers.push(() => {
        let pruned = false;
        for (const { option, row, box } of rows) {
          const active = optionActive(this.template, field, option, this.state.values);
          if (active) row.show();
          else row.hide();
          if (!active && box.checked) {
            box.checked = false;
            values[field.key] = ((values[field.key] as string[] | undefined) ?? []).filter((n) => n !== option.name);
            pruned = true;
          }
        }
        return pruned;
      });
    }
  }

  private addCustomRows(panel: HTMLElement) {
    const wrap = panel.createDiv("artifacts-field");
    wrap.createEl("label", { text: "More" });
    this.customList = wrap.createDiv();
    for (const row of this.state.custom) this.addCustomRow(row);
    const add = wrap.createEl("button", { cls: "artifacts-add", text: "+ Field" });
    add.addEventListener("click", () => {
      const row = { name: "", value: "" };
      this.state.custom.push(row);
      this.addCustomRow(row);
      this.changed();
    });
  }

  private addCustomRow(item: CustomRow) {
    const row = this.customList.createDiv("artifacts-custom-row");
    const name = row.createEl("input", { type: "text", placeholder: "Name" });
    const value = row.createEl("input", { type: "text", placeholder: "Value" });
    name.value = item.name;
    value.value = item.value;
    name.addEventListener("input", () => {
      item.name = name.value;
      this.changed();
    });
    value.addEventListener("input", () => {
      item.value = value.value;
      this.changed();
    });
    const remove = row.createEl("button", { text: "×", attr: { "aria-label": "Remove" } });
    remove.addEventListener("click", () => {
      this.state.custom = this.state.custom.filter((x) => x !== item);
      row.remove();
      this.changed();
    });
  }
}
