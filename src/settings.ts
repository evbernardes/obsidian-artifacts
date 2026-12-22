import type { Connection } from "./core/connection";
import type { PipelineStepText } from "./core/template";

/** A reusable chat message, picked by name in the composer. */
export interface CustomMessage {
  name: string;
  text: string;
}

/** A reusable build pipeline, saved in the settings and picked by name in a template. */
export interface PipelineDef {
  name: string;
  steps: PipelineStepText[];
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
  /** Reusable build pipelines; templates pick one by name in their `pipeline` key. */
  pipelines: PipelineDef[];
  /** Name of the pipeline used when a template does not choose one; "" for a single request. */
  defaultPipeline: string;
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

/** The pipeline shipped with the plugin: plan, content, page. Added to the settings on first load. */
export const STANDARD_PIPELINE: PipelineDef = {
  name: "Standard",
  steps: [
    {
      name: "Plan",
      prompt:
        "From the request above, write the plan of the page: its sections in order, what each section contains, and which controls, figures and data it needs. No HTML yet. End with a checklist of everything the page must include.",
    },
    {
      name: "Content",
      prompt:
        "Write the full real content of the page as structured Markdown: every section's text, all data as tables or JSON blocks, figure captions and control labels. No HTML yet. Use a placeholder only where the request leaves a value open, and say what each placeholder needs.",
    },
    {
      name: "Build the page",
      html: true,
      prompt:
        "Assemble the single-file HTML page from the plan and the content: inline CSS and JavaScript, working controls, figures as inline SVG, everything from the checklist. Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.",
    },
    {
      name: "Review and fix",
      prompt:
        "Review the built page against the request and the checklist: every button and control is wired and works, figures and any MathJax/LaTeX render, the layout holds at phone width, and nothing from the checklist is missing or a placeholder. Fix what you find. Then reply with the complete corrected HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.",
    },
  ],
};

export const DEFAULT_SETTINGS: ArtifactsSettings = {
  artifactsFolder: "Artifacts",
  templatesFolder: "Artifacts/Templates",
  connections: [],
  defaultConnection: "",
  generationPrompt: DEFAULT_GENERATION_PROMPT,
  chatPrompt: DEFAULT_CHAT_PROMPT,
  customMessages: [],
  pipelines: [],
  defaultPipeline: "",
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
