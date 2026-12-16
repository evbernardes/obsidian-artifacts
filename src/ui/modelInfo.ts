// What the endpoint's /models entry reports about one model.
import { type App, Modal } from "obsidian";
import type { ModelInfo } from "../core/connection";
import { errorMessage } from "./progress";

export class ModelInfoModal extends Modal {
  constructor(app: App, private connName: string, private model: string, private load: () => Promise<ModelInfo[]>) {
    super(app);
  }

  async onOpen() {
    const { contentEl } = this;
    this.setTitle(this.model);
    const status = contentEl.createDiv({ cls: "artifacts-muted", text: "Loading…" });
    try {
      const info = (await this.load()).find((m) => m.id === this.model);
      const fields = Object.entries(info?.fields ?? {});
      if (!info) status.setText(`${this.connName} doesn't list ${this.model}`);
      else if (!fields.length) status.setText(`${this.connName} reports only the name`);
      else {
        status.remove();
        const table = contentEl.createEl("table", { cls: "artifacts-model-info" });
        for (const [key, value] of fields) {
          const row = table.createEl("tr");
          row.createEl("td", { text: key });
          const cell = row.createEl("td");
          if (typeof value === "number") cell.setText(value.toLocaleString());
          else if (typeof value === "string" || typeof value === "boolean") cell.setText(String(value));
          else cell.createEl("pre", { text: JSON.stringify(value, null, 2) });
        }
      }
    } catch (error) {
      status.className = "artifacts-error";
      status.setText(errorMessage(error));
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}
