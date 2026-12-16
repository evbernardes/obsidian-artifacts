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

/** Asks for a file from the computer; null when none is picked. */
export function chooseFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = createEl("input", { type: "file", attr: { accept: SOURCE_EXTENSIONS.map((e) => "." + e).join(",") } });
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}
