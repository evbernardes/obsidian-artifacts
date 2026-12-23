import type { Connection } from "./core/connection";
import { EDIT_FORMAT } from "./core/edits";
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
- Every control must be wired to a working handler, and the document must be complete down to </html>: a script cut off mid-line installs no handlers.
- Finish the page: real content and working controls, not a mockup or placeholders.`;

/** Earlier defaults: a saved prompt equal to one of them is replaced by the current one. */
export const OLD_GENERATION_PROMPTS = [
  `You build single-file web pages that open in a sandboxed frame inside Obsidian.
- Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single \`\`\`html code block, and nothing else.
- Inline your own CSS and JavaScript, with no build step. Load a library from a public CDN only when it does real work, such as MathJax for math; web fonts may load by URL. The page must stay readable if they fail to load.
- localStorage, sessionStorage and the clipboard may be refused: use them inside try/catch and keep working without them.
- No analytics, tracking or hidden network calls.
- Finish the page: real content and working controls, not a mockup or placeholders.`,
  `You build single-file web pages that open in a sandboxed frame inside Obsidian.
- Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single \`\`\`html code block, and nothing else.
- Inline your own CSS and JavaScript, with no build step. Load a library from a public CDN only when it does real work, such as MathJax for math; web fonts may load by URL. The page must stay readable if they fail to load.
- Save what the reader sets (theme, ticks, progress) in localStorage: it is kept for this page. The clipboard may be refused: use it inside try/catch and keep working without it.
- No analytics, tracking or hidden network calls.
- Finish the page: real content and working controls, not a mockup or placeholders.`,
];

/** The one-shot update instructions the chat replaced, as settings saved them. */
export const OLD_UPDATE_PROMPT = `You edit a single-file HTML page that opens in a sandboxed frame inside Obsidian.
- Apply the requested change and keep everything else as it is: content, structure, style and behaviour.
- Reply with the complete updated HTML document, from <!DOCTYPE html> to </html>, in a single \`\`\`html code block, and nothing else.`;

export const DEFAULT_CHAT_PROMPT = `You help change a single-file HTML page that opens in a sandboxed frame inside Obsidian. The current page is in the last message.
- Answer questions and discuss in short plain prose. Change the page only when asked.
${EDIT_FORMAT}
- Keep everything not asked for as it is.`;

/** The build step's instruction, shared by the shipped pipelines. */
const BUILD_PROMPT =
  "Build the single-file HTML page from the request and the earlier steps, if any: inline CSS and JavaScript, every control wired to a working handler, figures as inline SVG, everything the request and the checklist ask for, and a complete document down to </html>. Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.";

/** The review step's instruction, shared by the shipped pipelines: static checks, answered with edits to the page. */
const REVIEW_PROMPT =
  "Review the current page against the request and the checklist, if there is one. Check statically, in the code: every button and control has a matching element and an attached listener; MathJax/LaTeX is loaded with the right config and delimiters; the layout holds at phone width; nothing is a placeholder; nothing asked for is missing. Fix what you find and leave the rest of the page as it is.";

/** Step prompts shipped earlier, with what replaces them: a saved step still using one is brought up to date. */
export const OLD_STEP_PROMPTS = new Map([
  [
    "Assemble the single-file HTML page from the earlier steps: inline CSS and JavaScript, every control wired to a working handler, figures as inline SVG, everything from the checklist, and a complete document down to </html> — a script cut off mid-line installs no handlers. Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.",
    BUILD_PROMPT,
  ],
  [
    "Review the built page against the request and the checklist. Check statically, in the code: the document is complete and ends with </html>; the <script> is not truncated mid-statement (a cut mid-line, like a lone out.push(, installs no handlers); every button and control has a matching element and an attached listener; MathJax/LaTeX is loaded with the right config and delimiters; the layout holds at phone width; nothing is a placeholder. Fix what you find. Then reply with the complete corrected HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.",
    REVIEW_PROMPT,
  ],
  [
    "Assemble the single-file HTML page from the earlier steps: inline CSS and JavaScript, every control wired to a working handler, figures as inline SVG, everything from the checklist, and a complete document down to </html> — a script cut off mid-line installs no handlers. Keep the whole document under about 40k tokens: concise markup, no repeated boilerplate, so the reply is never cut off. Reply with one complete HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.",
    BUILD_PROMPT,
  ],
  [
    "Review the built page against the request and the checklist. Check statically, in the code: the document is complete and ends with </html>; the <script> is not truncated mid-statement (a cut mid-line, like a lone out.push(, installs no handlers); every button and control has a matching element and an attached listener; MathJax/LaTeX is loaded with the right config and delimiters; the layout holds at phone width; nothing is a placeholder. Fix what you find. If the page is too big to return whole, shorten it (compress markup, trim prose) rather than letting the reply get cut off. Then reply with the complete corrected HTML document, from <!DOCTYPE html> to </html>, in a single ```html code block, and nothing else.",
    REVIEW_PROMPT,
  ],
]);

/** The pipelines shipped with the plugin, added to the settings on first load. Standard is the default. */
export const SHIPPED_PIPELINES: PipelineDef[] = [
  {
    name: "Standard",
    steps: [
      {
        name: "Draft",
        prompt:
          "From the request above, write the draft of the page in one Markdown document: first a short outline (sections in order, what each contains, which controls, figures and data they need), then the full real content of every section — all text, data as tables or JSON blocks, figure captions and control labels. No HTML yet. Use a placeholder only where the request leaves a value open, and say what each placeholder needs. End with a checklist of everything the page must include.",
      },
      { name: "Build the page", html: true, prompt: BUILD_PROMPT },
      { name: "Review and fix", prompt: REVIEW_PROMPT },
    ],
  },
  {
    name: "Detailed",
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
      { name: "Build the page", html: true, prompt: BUILD_PROMPT },
      { name: "Review and fix", prompt: REVIEW_PROMPT },
    ],
  },
  {
    name: "Direct",
    steps: [
      { name: "Build the page", html: true, prompt: BUILD_PROMPT },
      { name: "Review and fix", prompt: REVIEW_PROMPT },
    ],
  },
];

/** The shipped pipeline used when a template does not choose one. */
export const DEFAULT_PIPELINE = "Standard";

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
