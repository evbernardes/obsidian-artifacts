// What an artifact's page saved in its browser storage, and the file that keeps it.

export type PageState = Record<string, string>;

/** state.json's text → its items; non-string values dropped; throws on invalid JSON. */
export function parseState(text: string): PageState {
  const items: unknown = JSON.parse(text)?.localStorage ?? {};
  return Object.fromEntries(Object.entries(items as object).filter(([, value]) => typeof value === "string")) as PageState;
}

export function stateText(items: PageState): string {
  return JSON.stringify({ localStorage: items }, null, 1);
}

export const STATE_MESSAGE = "artifacts-storage";
export const MAX_STATE_CHARS = 5_000_000;
