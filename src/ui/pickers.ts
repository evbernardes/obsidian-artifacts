import { type App, FuzzySuggestModal } from "obsidian";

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
