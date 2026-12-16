import { type App, FuzzySuggestModal, Modal } from "obsidian";

/** A searchable list; resolves the picked item, or null. */
export function pick<T>(app: App, items: T[], label: (item: T) => string, placeholder: string): Promise<T | null> {
  return new Promise((resolve) => {
    let chosen: T | null = null;
    const modal = new (class extends FuzzySuggestModal<T> {
      getItems() {
        return items;
      }
      getItemText(item: T) {
        return label(item);
      }
      onChooseItem(item: T) {
        chosen = item;
      }
      onClose() {
        // onChooseItem runs after onClose: wait a tick
        window.setTimeout(() => resolve(chosen), 0);
      }
    })(app);
    modal.setPlaceholder(placeholder);
    modal.open();
  });
}

/** One line of text, prefilled and selected; resolves null when cancelled. */
export function askText(app: App, title: string, value: string, action: string): Promise<string | null> {
  return new Promise((resolve) => {
    let result: string | null = null;
    const modal = new (class extends Modal {
      onOpen() {
        this.setTitle(title);
        const input = this.contentEl.createEl("input", { type: "text", cls: "artifacts-ask" });
        input.value = value;
        const submit = () => {
          result = input.value.trim() || null;
          this.close();
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            submit();
          }
        });
        const footer = this.contentEl.createDiv("artifacts-footer");
        footer.createDiv("artifacts-spacer");
        footer.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
        footer.createEl("button", { cls: "mod-cta", text: action }).addEventListener("click", submit);
        input.focus();
        input.select();
      }
      onClose() {
        resolve(result);
      }
    })(app);
    modal.open();
  });
}

/** A yes or no question; resolves true when the action button is pressed. */
export function confirm(app: App, question: string, action: string): Promise<boolean> {
  return new Promise((resolve) => {
    let yes = false;
    const modal = new (class extends Modal {
      onOpen() {
        this.setTitle(question);
        const footer = this.contentEl.createDiv("artifacts-footer");
        footer.createDiv("artifacts-spacer");
        footer.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
        footer.createEl("button", { cls: "mod-warning", text: action }).addEventListener("click", () => {
          yes = true;
          this.close();
        });
      }
      onClose() {
        resolve(yes);
      }
    })(app);
    modal.open();
  });
}
