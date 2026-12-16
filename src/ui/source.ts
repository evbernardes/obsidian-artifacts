// The text of a file given to a file field: PDF through Obsidian's PDF.js,
// HTML without its tags, anything else as text.
import { type App, loadPdfJs, type TFile } from "obsidian";

export const SOURCE_EXTENSIONS = ["pdf", "md", "txt", "tex", "html", "htm"];

interface PdfItem {
  str?: string;
  hasEOL?: boolean;
}

async function pdfText(data: ArrayBuffer): Promise<string> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const pages: string[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = (content.items as PdfItem[]).map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join("");
      pages.push(`[page ${n}]\n${text.trim()}`);
    }
  } finally {
    void doc.destroy();
  }
  return pages.join("\n\n");
}

function htmlText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript").forEach((el) => el.remove());
  return (doc.body?.innerText || doc.body?.textContent || "").trim();
}

export async function textOf(name: string, data: ArrayBuffer): Promise<string> {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return pdfText(data);
  const text = new TextDecoder().decode(data);
  return ext === "html" || ext === "htm" ? htmlText(text) : text;
}

export async function textOfVaultFile(app: App, file: TFile): Promise<string> {
  return textOf(file.name, await app.vault.readBinary(file));
}

export interface DropHandlers {
  /** A file from the computer. */
  file: (file: File) => void;
  /** An extension not in accept: receives the name for the error. */
  reject: (name: string) => void;
}

/** Takes the first file dropped on el, when its extension is in accept; other drags (text) pass through. */
export function dropFiles(el: HTMLElement, accept: string[], handlers: DropHandlers): void {
  const accepted = (name: string) => accept.includes(name.split(".").pop()?.toLowerCase() ?? "");
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
  const unmark = () => el.removeClass("is-drop-target");
  el.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    el.addClass("is-drop-target");
  });
  el.addEventListener("dragleave", (event) => {
    if (!el.contains(event.relatedTarget as Node | null)) unmark();
  });
  el.addEventListener("drop", (event) => {
    unmark();
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    if (accepted(file.name)) handlers.file(file);
    else handlers.reject(file.name);
  });
}

/** Asks for a file from the computer; null when none is picked. */
export function chooseFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = createEl("input", { type: "file", attr: { accept: SOURCE_EXTENSIONS.map((e) => "." + e).join(",") } });
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}
