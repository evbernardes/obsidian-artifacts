---
artifact-template: 1
name: Study roadmap
description: A complete study roadmap for a subject, in phases, with definitions, derivations, figures, demos, resources and exercises, exportable to Obsidian.
artifact-name: "{{title}}{{^title}}{{topic}} roadmap{{/title}}"
tabs: [Basics, Content, Page]
fields:
  - key: topic
    label: Subject
    tab: Basics
    hint: e.g. Gaussian belief propagation
    required: true
  - key: title
    label: Title
    tab: Basics
    hint: Defaults to the subject
  - key: goal
    label: Goal
    type: textarea
    tab: Basics
    hint: What should you be able to do at the end?
  - key: background
    label: Background
    type: textarea
    tab: Basics
    default: Proficient in Python and mathematics.
  - key: pace
    label: Pace
    tab: Basics
    default: A few hours a week
  - key: phases
    label: Phases
    tab: Basics
    default: 5 to 8 phases, from prerequisites to a capstone project
  - key: language
    label: Language
    type: select
    tab: Basics
    options: [English, Portuguese, Spanish, French, German]
  - key: extra
    label: Anything else
    type: textarea
    tab: Basics
  - key: parts
    label: Parts
    type: checks
    tab: Content
    options:
      - Key definitions with a running example
      - Switchable running examples
      - Derivations at three detail levels
      - Hover notes on symbols and numbers
      - Figures drawn in SVG
      - Interactive demos
      - Curated resources
      - Exercises
      - Capstone project
    default:
      - Key definitions with a running example
      - Switchable running examples
      - Derivations at three detail levels
      - Hover notes on symbols and numbers
      - Figures drawn in SVG
      - Interactive demos
      - Curated resources
      - Exercises
      - Capstone project
  - key: examples
    label: Running examples
    tab: Content
    default: Three tiny problems from different fields, with numbers that can be checked by hand
  - key: resources
    label: Links
    type: select
    tab: Content
    options:
      - Well-known works only; a Google Scholar or YouTube search link when unsure of the exact URL
      - Search links only
  - key: kinds
    label: Resources
    type: checks
    tab: Content
    options: [Papers and books, Videos and courses, Code repositories]
    default: [Papers and books, Videos and courses, Code repositories]
  - key: math
    label: Math
    type: select
    tab: Content
    options:
      - LaTeX rendered with MathJax
      - Plain text, no LaTeX
  - key: controls
    label: Controls
    type: checks
    tab: Page
    options:
      - Search, with / to focus it
      - name: Focus mode, one section at a time
        text: "Focus mode shows one section at a time, every section included, with previous and next buttons and a strip of dots, one per section."
      - Progress checkboxes saved locally
      - Pin a figure while scrolling
      - Copy each phase as Markdown
      - name: Copy the whole roadmap as Markdown
        when: Copy each phase as Markdown
      - Show the Markdown
      - Light and dark theme
    default:
      - Search, with / to focus it
      - Focus mode, one section at a time
      - Progress checkboxes saved locally
      - Pin a figure while scrolling
      - Copy each phase as Markdown
      - Copy the whole roadmap as Markdown
      - Show the Markdown
      - Light and dark theme
  - key: style
    label: Style
    type: textarea
    tab: Page
    default: Calm and readable. A sticky table of contents on the left, one reading column, each phase a card. Serif headings, sans-serif body, monospace labels, one accent colour.
  - key: tag
    label: Tag prefix
    tab: Page
    hint: e.g. gbp; defaults to a short form of the subject
---
# {{title}}{{^title}}{{topic}} roadmap{{/title}}

Build a complete study roadmap for **{{topic}}**, written in {{language}}. Date: {{today}}.

It is a single page the reader studies from for weeks: it teaches, not only lists. Every phase must be finished, with real content, never placeholders.

## Reader

- Background: {{background}}
- Pace: {{pace}}
{{#goal}}
- Goal: {{goal}}
{{/goal}}

## Structure

- {{phases}}. Each phase has a number, a title, a time estimate at the pace above, and a one-paragraph goal saying why it comes at this point.
- In each phase: key ideas (3 to 6, precise, with the formulas that matter), then the parts below, then exercises.
- Order the phases so each one only needs the earlier ones. Mention in a phase's goal where a reader in a hurry can start.

Include these parts:
{{#parts}}
- {{.}}
{{/parts}}

## How the parts work

- Key definitions: a "Start here" section before phase 1 with 12 to 20 terms. Each has a short definition, an example on the running example with real numbers, links to the references that define it, and a link to the phase that teaches it.
- Running examples: {{examples}}. One small figure shows the example; every number in the definitions comes from it. With switchable examples, a button row swaps the example, its figure and every example text; the choice is remembered.
- Derivations: under each definition that has a result, a row of buttons Hide / Short / Full. Short gives the 2 to 4 key steps, Full every step, with a note per step on what was done. A global row sets the level for all of them.
- Hover notes: in the examples and derivations, every symbol and every number is underlined and shows on hover or tap where it comes from ("1/4: the prior's precision, 1 / variance"). Write one note per symbol and per number; no number appears without its source.
- Figures: drawn in SVG from code, one to three per phase, each with a short bold title and a caption that says what to notice. They explain, not decorate: plots of the actual functions, the structure of the method, a step-by-step flow.
- Interactive demos: one or two small simulations of the method itself, with Step, Run and Reset buttons and a live line of numbers (iteration, error) compared against an exact answer.
- Resources, per phase: {{#kinds}}{{.}}; {{/kinds}}each with title, authors, year, venue, a type tag (read, watch or code) and one sentence on why and which part to read. Links: {{resources}}. Tag search links as "search", and say in the footer that they open a search, so they never break.
- Exercises: concrete tasks with a check ("compare with the direct solve"), small enough for one sitting.
- Capstone project: a final phase that builds one complete system from scratch, with two or three project ideas and how to check the result.

## Facts

You cannot browse the web. Only cite works you are sure exist, with the authors and year you are sure of; when unsure of the exact URL, use the search link. Never invent results, numbers or quotes. In the hero, say in one line how recent your knowledge is.

## Page

- Math: {{math}}. Write math in LaTeX inside the data, with inline $...$ and display $$...$$.
- Style: {{style}}
- Hero: eyebrow ("Study roadmap · field"), title, a short lede saying what the path is, the main actions, and a legend of the resource tags.
- Table of contents: phase number, title, and resources done per phase.
{{#controls.length}}
- Controls:
{{#controls}}
  - {{.}}
{{/controls}}
{{#controls_texts}}
- {{.}}
{{/controls_texts}}
{{/controls.length}}
- Keyboard: / for search, F for focus mode, arrow keys to move in focus mode, Esc to leave it.
- Everything works by mouse, keyboard and touch, and on a phone width: the table of contents moves above the content.

## Data and Markdown export

Keep all content as data in the script (phases, definitions, examples, notes on symbols, resources) and build both the page and the Markdown from it.

The Markdown is for Obsidian. Options next to the copy button: include YAML frontmatter, and resources as tasks. Tag prefix: {{tag}}{{^tag}}a short form of the subject{{/tag}}. A phase exports as:

````markdown
## 3. Phase title

> [!goal] ≈ 1–2 weeks
> The phase goal.

### Key ideas
- An idea with inline math $\eta = \Lambda\mu$ and display math:
  $$p(x) \propto \exp(-\tfrac12 x^\top \Lambda x)$$

### Figures
- **Figure title**: the caption.

### Resources
- [ ] [Title](url) · Authors · Venue, year #prefix/read
    - Why to read it.
- [ ] [Search: subject talk](search url) · YouTube #prefix/watch (search link)

### Exercises
- [ ] A concrete task.
````

The whole roadmap adds frontmatter (title, tags, created), a one-line path summary ("Path: A → B → C"), the definitions as a list, and every phase. Ticked resources export as `- [x]`.
{{#custom.length}}

## Also

{{#custom}}
- {{name}}: {{value}}
{{/custom}}
{{/custom.length}}
{{#extra}}

## Notes

{{extra}}
{{/extra}}
