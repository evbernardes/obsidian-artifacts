---
artifact-template: 1
name: Interactive explorer
description: A searchable, filterable guide to the options in one topic, with comparisons and Markdown export.
artifact-name: "{{title}}{{^title}}{{topic}}{{/title}}"
tabs: [Basics, Content, Compare, Page]
fields:
  - key: topic
    label: Topic
    tab: Basics
    hint: e.g. Open-source note-taking apps
    required: true
  - key: title
    label: Title
    tab: Basics
    hint: Defaults to the topic
  - key: goal
    label: Goal
    type: textarea
    tab: Basics
    hint: What should it help you decide or do?
  - key: audience
    label: Audience
    type: textarea
    tab: Basics
    default: A curious, technically literate reader.
  - key: language
    label: Language
    type: select
    tab: Basics
    options: [English, Portuguese, Spanish, French, German]
  - key: extra
    label: Anything else
    type: textarea
    tab: Basics
  - key: categories
    label: Categories
    type: lines
    tab: Content
    hint: One per line, or leave empty to let the model choose
  - key: count
    label: Entries
    tab: Content
    default: Around 20 to 30 strong entries; fewer is better than padding.
  - key: include
    label: Include
    type: textarea
    tab: Content
    hint: What makes an entry worth including?
  - key: exclude
    label: Leave out
    type: textarea
    tab: Content
  - key: evidence
    label: Facts
    type: select
    tab: Content
    options:
      - Only what you know with confidence; mark anything uncertain as unverified.
      - Broad; include promising entries and mark unverified details clearly.
  - key: criteria
    label: Criteria
    type: checks
    tab: Compare
    options: [Features, Ease of use, Maturity, Cost, Privacy, Platform support, Documentation, Community, Performance, Accessibility, Portability, Integrations]
    default: [Features, Ease of use, Maturity, Cost, Platform support]
  - key: scoring
    label: Scoring
    type: select
    tab: Compare
    options:
      - 1 to 5 with written definitions; Unknown rather than a guess.
      - 1 to 10 with written definitions and a short rationale.
      - Labels only, no numbers.
  - key: recommendation
    label: Recommendations
    type: textarea
    tab: Compare
    default: A favourite per category with a "best for" label, and the trade-offs rather than one universal winner.
  - key: style
    label: Style
    type: textarea
    tab: Page
    default: Calm, modern and readable; clear hierarchy, one subtle accent colour, no clutter.
  - key: theme
    label: Theme
    type: select
    tab: Page
    options:
      - Follow the system, with a Light / Dark switch
      - Light
      - Dark
  - key: layout
    label: Layout
    type: select
    tab: Page
    options:
      - Cards with expandable details
      - Compact table
      - Long page with a table of contents
  - key: interactions
    label: Controls
    type: checks
    tab: Page
    options: [Search, Filters, Sorting, Side-by-side comparison, Shortlist, Copy as Markdown, Download as Markdown, Print]
    default: [Search, Filters, Sorting, Side-by-side comparison, Copy as Markdown]
---
# {{title}}{{^title}}{{topic}}{{/title}}

Build an interactive explorer about **{{topic}}**, written in {{language}}. Date: {{today}}.

{{#goal}}
## Goal

{{goal}}
{{/goal}}

## Audience

{{audience}}

## Content

- Entries: {{count}}
{{#include}}
- Include: {{include}}
{{/include}}
{{#exclude}}
- Leave out: {{exclude}}
{{/exclude}}
- Facts: {{evidence}} You cannot browse the web: never invent versions, prices, dates or links, and say how recent your knowledge is.
{{#categories.length}}
- Categories:
{{#categories}}
  - {{.}}
{{/categories}}
{{/categories.length}}

## Comparison

{{#criteria.length}}
Compare the entries on:
{{#criteria}}
- {{.}}
{{/criteria}}
{{/criteria.length}}

- Scoring: {{scoring}}
- Recommendations: {{recommendation}}

## Page

- Style: {{style}}
- Theme: {{theme}}
- Layout: {{layout}}
{{#interactions.length}}
- Controls:
{{#interactions}}
  - {{.}}
{{/interactions}}
{{/interactions.length}}

Keep the entries as one data list in the script, and build every view and export from it. Markdown exports use YAML frontmatter, headings and tables, and no guessed wikilinks.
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
