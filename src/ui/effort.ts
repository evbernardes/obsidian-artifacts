// The reasoning effort dropdown, as Settings and the chat show it.
import { type Connection, effortOf, REASONING_EFFORTS } from "../core/connection";

/** Fills a select with the efforts; refused ones are greyed and marked, the current one selected. */
export function fillEfforts(select: HTMLSelectElement, conn: Connection): void {
  select.empty();
  const current = effortOf(conn);
  const refused = conn.perModel[conn.model]?.refused ?? {};
  const values = REASONING_EFFORTS.includes(current) ? REASONING_EFFORTS : [...REASONING_EFFORTS, current];
  for (const e of values) {
    const option = select.createEl("option", { value: e, text: e || "not sent" });
    if (e in refused) {
      option.disabled = true;
      option.text += " · refused";
      option.title = refused[e];
    }
  }
  select.value = current;
}
