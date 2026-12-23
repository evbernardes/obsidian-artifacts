---
artifact-template: 1
name: Paper roadmap
description: A study roadmap built from a paper you give it, with what to learn first, a walkthrough of the paper backed by quotes, figures, demos and exercises.
artifact-name: "{{title}}{{^title}}{{paper_name}}{{/title}}"
tabs: [Basics, Content, Page]
fields:
  - key: paper
    label: Paper
    type: file
    tab: Basics
    hint: PDF, Markdown, text, TeX or HTML
    required: true
    max: 200000
  - key: title
    label: Title
    tab: Basics
    hint: Defaults to the file name
  - key: goal
    label: Goal
    type: textarea
    tab: Basics
    hint: What do you want from this paper?
  - key: background
    label: Background
    type: textarea
    tab: Basics
    default: Proficient in Python and mathematics.
  - key: depth
    label: Depth
    type: select
    tab: Basics
    options:
      - Read it closely, every derivation step by step
      - Understand the main ideas and results
      - Reproduce its main experiment
  - key: pace
    label: Pace
    tab: Basics
    default: A few hours a week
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
      - Prerequisite phases
      - Walkthrough of the paper by section
      - Key definitions with a running example
      - Derivations at three detail levels
      - Hover notes on symbols and numbers
      - Figures drawn in SVG
      - Interactive demos
      - Related reading
      - Exercises and self-check questions
      - Follow-up project
    default:
      - Prerequisite phases
      - Walkthrough of the paper by section
      - Key definitions with a running example
      - Derivations at three detail levels
      - Hover notes on symbols and numbers
      - Figures drawn in SVG
      - Interactive demos
      - Related reading
      - Exercises and self-check questions
  - key: resources
    label: Links
    type: select
    tab: Content
    options:
      - Well-known works only; a Google Scholar or YouTube search link when unsure of the exact URL
      - Search links only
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
    hint: Defaults to a short form of the paper's subject
---
# {{title}}{{^title}}Roadmap for {{paper_name}}{{/title}}

Build a complete study roadmap for the paper given below, written in {{language}}. Date: {{today}}.

It is a single page the reader studies from: first what to learn before the paper, then the paper itself, then where to go next. Every section must be finished, with real content, never placeholders.

## Reader

- Background: {{background}}
- Depth: {{depth}}
- Pace: {{pace}}
{{#goal}}
- Goal: {{goal}}
{{/goal}}

## Structure

Include these parts:
{{#parts}}
- {{.}}
{{/parts}}

- Hero: the paper's title, authors, year and venue as the text gives them, a link only if the text contains one, a short lede on what the paper does and what this roadmap covers, and a "paper map": the paper's sections in order, one line each, with the phase that covers it.
- Prerequisite phases: what the reader must know before reading, judged against the background above, as numbered phases with a time estimate, goal, key ideas and resources. Skip what the background already covers.
- Walkthrough: one phase per part of the paper (or per group of sections). For each: what it says, how it works, the key equations with what each term means, the paper's own worked examples step by step, and what to check while reading.
- Key definitions: a "Start here" section with the paper's terms, each with a definition, an example with numbers, the section where it appears, and the phase that teaches it. Use the paper's notation.
- Derivations: Hide / Short / Full buttons under each result. Full fills in the steps the paper skips, each step with a note.
- Hover notes: every symbol and number in examples and derivations shows where it comes from.
- Figures: SVG drawn from code, with a short title and a caption saying what to notice. Redraw the paper's key diagrams and plots from what the text describes; never invent data.
- Interactive demos: a small simulation of the paper's method, with Step, Run and Reset, compared against an exact or reference answer.
- Related reading: the works the paper builds on and the follow-ups you know of, each with authors, year, a type tag (read, watch or code) and why it matters here. Links: {{resources}}. Tag search links as "search".
- Exercises: tasks with a check, and 3 to 5 self-check questions per walkthrough phase.
- Follow-up project: one project that extends or reproduces the paper, with how to check the result.

## Sourcing rules

- Base everything about the paper on the text below, not on memory.
- Every claim about the paper (what it proposes, how the method works, results, limitations, its examples) shows under it a quote copied character for character from the text, 5 to 40 words, plain words without LaTeX, with the section it comes from ("§3.2"). Drop any claim you cannot back with such a quote.
- Never invent numbers, data, results or examples. Worked examples only walk through examples the paper itself gives, with its own symbols and numbers. Examples you make up to teach a prerequisite are fine, but say they are not from the paper.
- Cite sections rather than equation numbers.
- The text was extracted from a file, so layout and equations may be garbled: rebuild equations from context and say where you are unsure.
- If the text is not a paper, or too incomplete to explain it, say so plainly in the hero and keep to what it does contain.
- You cannot browse the web: cite other works only when you are sure they exist; when unsure of the URL, use a search link.
{{#paper_cut}}
- The text is cut: only the first part of the paper ({{paper_length}} characters in total) is below. Say in the hero which sections you could not see.
{{/paper_cut}}

## Page

- Math: {{math}}. Write math in LaTeX inside the data, with inline $...$ and display $$...$$.
- Style: {{style}}
- Quotes show as a small muted block under their claim, with the section in bold.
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
- Everything works by mouse, keyboard and touch, and on a phone width.

## Data and Markdown export

Keep all content as data in the script and build both the page and the Markdown from it.

The Markdown is for Obsidian, with options for YAML frontmatter and resources as tasks. Tag prefix: {{tag}}{{^tag}}a short form of the paper's subject{{/tag}}. A phase exports as:

````markdown
## 4. Section 3: the method

> [!goal] ≈ 1 week
> The phase goal.

### Key ideas
- A claim with math $x = A^{-1}b$.
    > §3.2: “a sentence copied from the paper”

### Resources
- [ ] [Title](url) · Authors · Venue, year #prefix/read
    - Why to read it.

### Exercises
- [ ] A concrete task.
````

The whole roadmap adds frontmatter (title, authors, year, tags, created), the paper map, the definitions as a list, and every phase.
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

## The paper: {{paper_name}}

PAPER START
{{paper}}
PAPER END

Now build the page as described above.
