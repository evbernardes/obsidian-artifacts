import type { Connection } from "./core/connection";

/** A reusable chat message, picked by name in the composer. */
export interface CustomMessage {
  name: string;
  text: string;
}

export interface ArtifactsSettings {
  artifactsFolder: string;
  templatesFolder: string;
  connections: Connection[];
  /** Id of the connection used unless another is picked. */
  defaultConnection: string;
  generationPrompt: string;
  chatPrompt: string;
  customMessages: CustomMessage[];
  /** The folders of the side pane's directory view, "a/b" for nested; kept even while empty. */
  groups: string[];
}

export const DEFAULT_GENERATION_PROMPT = `You build single-file web pages that open in a sandboxed frame inside Obsidian.
- Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single \`\`\`html code block, and nothing else.
- Inline your own CSS and JavaScript, with no build step. Load a library from a public CDN only when it does real work, such as MathJax for math; web fonts may load by URL. The page must stay readable if they fail to load.
- Save what the reader sets (theme, ticks, progress) in localStorage: it is kept for this page. The clipboard may be refused: use it inside try/catch and keep working without it.
- No analytics, tracking or hidden network calls.
- Finish the page: real content and working controls, not a mockup or placeholders.`;

/** Earlier defaults: a saved prompt equal to one of them is replaced by the current one. */
export const OLD_GENERATION_PROMPTS = [
  `You build single-file web pages that open in a sandboxed frame inside Obsidian.
- Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single \`\`\`html code block, and nothing else.
- Inline your own CSS and JavaScript, with no build step. Load a library from a public CDN only when it does real work, such as MathJax for math; web fonts may load by URL. The page must stay readable if they fail to load.
- localStorage, sessionStorage and the clipboard may be refused: use them inside try/catch and keep working without them.
- No analytics, tracking or hidden network calls.
- Finish the page: real content and working controls, not a mockup or placeholders.`,
];

/** The one-shot update instructions the chat replaced, as settings saved them. */
export const OLD_UPDATE_PROMPT = `You edit a single-file HTML page that opens in a sandboxed frame inside Obsidian.
- Apply the requested change and keep everything else as it is: content, structure, style and behaviour.
- Reply with the complete updated HTML document, from <!DOCTYPE html> to </html>, in a single \`\`\`html code block, and nothing else.`;

export const DEFAULT_CHAT_PROMPT = `You help change a single-file HTML page that opens in a sandboxed frame inside Obsidian. The current page is in the last message.
- Answer questions and discuss in short plain prose. Change the page only when asked.
- To change it, reply with edit blocks, as many as needed, each:
\<<<<<<< SEARCH
exact lines copied from the current page
\=======
the lines that replace them
\>>>>>>> REPLACE
- SEARCH must match the page exactly and only once: copy a few unique lines, not large parts.
- Only when most of the page changes, reply instead with the whole page, from <!DOCTYPE html> to </html>, in one \`\`\`html code block.
- Keep everything not asked for as it is.`;

export const DEFAULT_SETTINGS: ArtifactsSettings = {
  artifactsFolder: "Artifacts",
  templatesFolder: "Artifacts/Templates",
  connections: [],
  defaultConnection: "",
  generationPrompt: DEFAULT_GENERATION_PROMPT,
  chatPrompt: DEFAULT_CHAT_PROMPT,
  customMessages: [],
  groups: [],
};

export function newConnection(): Connection {
  return {
    id: Math.random().toString(36).slice(2, 10),
    name: "New connection",
    baseUrl: "http://localhost:8000/v1",
    model: "",
    perModel: {},
    maxTokens: 0,
    timeoutSeconds: 300,
    apiKeySecret: "",
  };
}
