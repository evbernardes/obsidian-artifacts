// Importing a page as a new artifact: pasted, from a file, or from a URL.
import { Modal, requestUrl, Setting } from "obsidian";
import type ArtifactsPlugin from "../main";
import { errorMessage } from "./progress";
import { dropFiles } from "./source";

export interface ImportResult {
  name: string;
  source: string;
  html: string;
  /** Add as a new version of this artifact's note, instead of creating a new artifact. */
  target?: string;
}

/** claude.ai pages load the artifact through the signed-in app, so they can't be fetched. */
export function needsBrowser(url: string): boolean {
  try {
    return /(^|\.)claude\.ai$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function titleOf(html: string): string {
  return html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? "";
}

export class ImportModal extends Modal {
  private resolve: (result: ImportResult | null) => void = () => {};
  private done = false;
  private name = "";
  private source = "";
  private html = "";
  private fileName = "";

  constructor(private plugin: ArtifactsPlugin, private target = "") {
    super(plugin.app);
  }

  ask(): Promise<ImportResult | null> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  private finish(result: ImportResult | null) {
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
    const { contentEl } = this;
    this.modalEl.addClass("artifacts-modal");
    this.setTitle("Import artifact");

    let nameInput: HTMLInputElement;
    let fetchButton: HTMLButtonElement;
    let openButton: HTMLButtonElement;
    let importButton: HTMLButtonElement;
    const errorEl = contentEl.createDiv("artifacts-error");
    errorEl.hide();
    const textarea = createEl("textarea", { cls: "artifacts-import-html", attr: { placeholder: "Paste HTML", rows: "10" } });

    const update = () => {
      const isUrl = /^https?:\/\//.test(this.source);
      openButton.disabled = !isUrl;
      fetchButton.disabled = !isUrl || needsBrowser(this.source);
      textarea.placeholder = needsBrowser(this.source) ? "Paste the HTML copied from the opened link" : "Paste HTML";
      importButton.disabled = !this.html.trim();
      if (!this.name && titleOf(this.html)) {
        this.name = titleOf(this.html);
        nameInput.value = this.name;
      }
    };
    const fail = (message: string) => {
      errorEl.setText(message);
      errorEl.show();
    };
    const readFile = async (name: string, read: () => Promise<string>) => {
      try {
        this.html = await read();
        this.fileName = name;
        textarea.value = this.html;
        if (!this.name) {
          this.name = name.replace(/\.html?$/i, "");
          nameInput.value = this.name;
        }
        update();
      } catch (error) {
        fail(`Reading ${name} failed: ${errorMessage(error)}`);
      }
    };
    dropFiles(this.modalEl, ["html", "htm"], {
      file: (f) => void readFile(f.name, () => f.text()),
      reject: (name) => fail(`${name} is not an HTML file`),
    });

    new Setting(contentEl).setName("Link").addText((t) => {
      t.setPlaceholder("https://…").onChange((v) => {
        this.source = v.trim();
        update();
      });
    })
      .addButton((b) => {
        openButton = b.buttonEl;
        b.setButtonText("Open").onClick(() => window.open(this.source));
      })
      .addButton((b) => {
        fetchButton = b.buttonEl;
        b.setButtonText("Fetch").onClick(async () => {
          errorEl.hide();
          try {
            const response = await requestUrl({ url: this.source, throw: false });
            if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
            this.html = response.text;
            textarea.value = this.html;
            update();
          } catch (error) {
            fail(`Fetch failed: ${errorMessage(error)}`);
          }
        });
      });

    new Setting(contentEl).setName("File").addButton((b) =>
      b.setButtonText("Choose…").onClick(() => {
        const input = createEl("input", { type: "file", attr: { accept: ".html,.htm,text/html" } });
        input.addEventListener("change", () => {
          const file = input.files?.[0];
          if (file) void readFile(file.name, () => file.text());
        });
        input.click();
      }),
    );

    contentEl.appendChild(textarea);
    textarea.addEventListener("input", () => {
      this.html = textarea.value;
      update();
    });

    new Setting(contentEl).setName("Name").addText((t) => {
      nameInput = t.inputEl;
      t.onChange((v) => (this.name = v));
    });

    new Setting(contentEl).setName("Add as a new version of").addDropdown((d) => {
      d.addOption("", "New artifact");
      for (const a of this.plugin.store.listArtifacts()) d.addOption(a.path, a.name);
      d.setValue(this.target).onChange((v) => {
        this.target = v;
        nameInput.disabled = !!v;
        importButton.setText(v ? "Add version" : "Import");
      });
      nameInput.disabled = !!this.target;
    });

    const footer = contentEl.createDiv("artifacts-footer");
    footer.createDiv("artifacts-spacer");
    footer.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.finish(null));
    importButton = footer.createEl("button", { cls: "mod-cta", text: this.target ? "Add version" : "Import" });
    importButton.addEventListener("click", () => {
      if (!/<[a-z!]/i.test(this.html)) {
        fail("This is not HTML");
        return;
      }
      this.finish({
        name: this.name.trim() || titleOf(this.html) || "Imported",
        source: this.source || (this.fileName ? `file ${this.fileName}` : "pasted"),
        html: this.html,
        ...(this.target ? { target: this.target } : {}),
      });
    });
    update();
  }
}
