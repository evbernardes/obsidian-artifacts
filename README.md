# Artifacts for Obsidian

Generate single-file HTML pages from prompt templates with any OpenAI-compatible endpoint, view them inside Obsidian, and change them by chat with every version kept.

## Install

Build and copy the plugin into a vault:

```
npm install
npm run build
npm run install-plugin -- "/path/to/vault"
```

On Windows use a path like `"C:\Users\me\Vault"`. Then reload Obsidian and enable **Artifacts** under Community plugins.

## Side pane

The ribbon icon opens the Artifacts pane. A toggle at the top switches between **Artifacts** and **Templates**.

| Artifacts action | Does |
| --- | --- |
| New | Pick a template, fill its form, generate |
| Import | Paste HTML, pick or drop a file, or fetch a URL, as a new artifact or a new version of an existing one |
| Chat | Open the chat of the artifact viewed last |

Artifacts sit in folders you make: **New folder** adds one (`a/b` nests), and an artifact's folder button, or dragging its row onto a folder, moves it there; dropping on the list background moves it back to the root. A folder's row folds its artifacts away (remembered across restarts) and right-click renames or deletes it. Click an artifact to open it. A link to its note, such as `[[My artifact]]`, opens the artifact too; its note opens from the artifact's toolbar or the file explorer. Its pencil button, also in the artifact's toolbar, renames its note and folder. Its trash button deletes it with all its versions, after asking. The toolbar's download button imports a page as a new version of the artifact, based on the version shown.

In **Templates**, click a template to edit it. Each one also has buttons for a new artifact, a duplicate and deletion, and **New template** starts from a copy of the default one.

The editor has the template's details, its fields and its prompt. **Fields** shows one tab per form tab: **+ Tab** adds one, each tab carries rename and remove buttons, **+ Field** adds a field to it, and a field's move button sends it to another tab. **Open note** opens the Markdown note instead, and saving from the editor rewrites the frontmatter, dropping YAML comments. Options with a `text` or a `when` are edited in the note; the editor only shows their names.

## Connections

Settings → Artifacts → Connections. Each connection has a URL (such as `http://localhost:8000/v1`), a model, a reasoning effort for each model, max tokens and a timeout. **Models** lists what the endpoint offers, and **Test** sends a short hello. The info button beside the model shows what the endpoint reports about it, such as context length or input types; many endpoints report only the name.

**Check** beside Reasoning sends one short request per effort and greys out the ones the endpoint refuses. A server that ignores the setting accepts them all.

API keys live in Obsidian's keychain, on each device, never in the vault. Pick or create one with the API key field.

Before each run the plugin checks that the URL answers and offers the model. If not, it shows why and offers the other connections, or the endpoint's other models.

## Templates

A template is a note in the templates folder (default `Artifacts/Templates`). Its frontmatter declares the form; its body is the prompt, written with [Mustache](https://mustache.github.io/mustache.5.html) tags.

The first run adds the default templates; **Add default templates** in the settings puts back any that are missing.

| Template | Makes |
| --- | --- |
| Interactive explorer | A searchable guide to the options in one topic |
| Study roadmap | A study path for a subject: phases, definitions, derivations, figures, demos, resources, exercises |
| Paper roadmap | The same from a paper you give it, with what to learn first and a walkthrough backed by quotes |

```yaml
---
name: Reading list
description: A page of books on one subject
artifact-name: "{{subject}}"
tabs: [Basics, Page]
fields:
  - key: subject
    label: Subject
    required: true
  - key: count
    label: Books
    default: "10"
  - key: themes
    label: Themes
    type: lines
  - key: features
    label: Controls
    type: checks
    tab: Page
    options: [Search, Filters, Print]
    default: [Search]
---
A page listing {{count}} books on {{subject}}.
{{#themes.length}}
Themes:
{{#themes}}
- {{.}}
{{/themes}}
{{/themes.length}}
```

| Field key | Meaning |
| --- | --- |
| `key` | Name used in the prompt, letters, digits and `_` |
| `label` | Shown in the form |
| `type` | `text` (default), `textarea`, `select`, `checks`, `lines` or `file` |
| `tab` | Tab the field sits in; defaults to the first |
| `hint` | Placeholder and tooltip |
| `default` | Starting value; a list for `checks` |
| `options` | Choices for `select` and `checks`, as plain names or mappings with `name`, `text` and `when` |
| `required` | Generate refuses while it is empty |
| `max` | Characters kept from a `file`, 200,000 by default |

A `file` field takes a PDF, Markdown, text, TeX or HTML file from the computer or the vault, picked or dropped on the field, and puts its text in the prompt as `{{key}}`. It also gives `{{key_name}}`, `{{key_length}}` and `{{key_cut}}`, true when the text was cut to `max`. The artifact's note keeps the prompt with a placeholder instead of the text. A scanned PDF has no text to read.

`lines` and `checks` become lists: loop over them with `{{#key}}…{{/key}}`, and test them with `{{#key.length}}`. A text field works as a condition too: `{{#goal}}…{{/goal}}` shows only when it is filled.

An option can be a mapping with `name`, `text` and `when` instead of a plain name. The `text` joins the prompt when the option is chosen: `{{#key_texts}}…{{/key_texts}}` lists the texts of a `checks` field and `{{key_text}}` gives the one of a `select`. The `when` names an option of the same field or another field's key, and the option counts only while that option is checked or that field is filled. In the form, an option appears only while its `when` holds, and turning the condition off clears what was chosen.

Also available: `{{today}}`, and `{{#custom}}{{name}}: {{value}}{{/custom}}` for the extra rows added under **+ Field**. Optional note keys: `system` replaces the generation instructions for this template; `artifact-name` names new artifacts (it defaults to `{{title}}`).

A build can run as a pipeline: sequential model calls, one per step, each seeing the rendered prompt, its own instruction and the previous steps' outputs. A step not flagged `html` and not last is sent a pipeline system prompt (plain Markdown, no HTML), so it cannot answer with the page.

Pipelines are saved in the settings under **Pipelines**, one of them, or **No pipeline**, set as the default. One without two complete steps is marked incomplete and can't be set as the default. A fresh install gets the shipped pipelines: **Standard** (draft → build → review, the default), **Detailed** (plan → content → build → review) and **Direct** (build → review). A template picks its pipeline in the `pipeline` key:

- absent, or `default`: the default set in the settings;
- `none`: a single generate request, no pipeline;
- any other name: that saved pipeline;
- a list of steps: a custom pipeline only for this template — the editor's Pipeline tab can save it as a reusable pipeline.

```yaml
pipeline: Standard   # the default pipeline
# or a named one:
pipeline: Paper pipeline
# or the template's own steps (at least two, each with a name and a prompt):
pipeline:
  - name: Gather requirements
    prompt: Collect everything the page must contain.
  - name: Build
    prompt: Produce the page in one ```html block.
    html: true        # may produce the HTML page; gets the generation instructions
  - name: Review and fix
    prompt: Check every control, figure and formula; fix what is broken.
```

A step flagged `html: true` (and always the last step) is sent the generation instructions instead of the plain-Markdown pipeline prompt, so a page can be built and then reviewed in a later step. Once there is a page, such a step gets it and changes it with edit blocks, like the chat, or returns a whole new page; the page saved is the one the last step leaves. A step whose reply is cut off at the token limit fails instead of passing on half an answer.

Each run keeps its files in a hidden `.run/<job-id>/` folder inside the artifact's folder: `run.json` records the steps and their status, and one `step-<n>-<name>.md` file per step holds the step's prompt and, once done, the model's reply under an **Output** heading. A step that makes the page also keeps it as `step-<n>-<name>.html`. Obsidian does not show folders starting with a dot: open `.run` from your file manager. A failed or stopped run resumes where it left off: **Retry** skips the steps already done and continues from the failed one. **Stop** keeps a run for later, while **Cancel** and **Dismiss** ask, then move the unfinished artifact to the trash.

The form's **Prompt** button shows the rendered prompt, and **Copy prompt** copies it for use elsewhere.

## Artifacts

Each artifact is a folder in `Artifacts/` with its versions `v1.html`, `v2.html`… and a note. The folder also keeps `state.json`, what the page saved, `draft.json` and `draft/` while a chat draft is open, and `chat/`, the chats of committed versions. The note's frontmatter lists every version: what was asked, the version it was made from, connection, model and time. A `head` key names the version the artifact opens at; absent, it opens at the latest. The pin by the version picker sets the selected version as head, and unpins it when it already is; a commit made from a pinned head moves the pin to the new version. Sharing serves the head too. The trash deletes the version after a confirmation, unless the draft is based on it, and committing a draft based on the head deletes the versions after it, after a confirmation. The form values and the prompt are saved there too.

The view shows:

| Mode | Shows |
| --- | --- |
| Page | The page in a sandboxed frame |
| Changes | Lines changed since the version it was made from |
| Before / after | Both versions side by side, scrolling together unless the arrows button is off |

The toolbar's mode icons pick the view: the page icon shows the page, the diff icon shows a diff. From the page, the diff icon returns to the diff last used; on a diff, it flips between Changes (code) and Before / after (pages). The ⋮ icon at the end holds the tab's menu (close, split, plus what other plugins add). Page and Before / after zoom with the − and + buttons by the mode icons, from 50% to 200%, shared by every artifact view.

The chat button opens a conversation about the artifact; drag the edge between the page and the chat to resize it (double-click resets), and in a narrow view the edge resizes its height. The dropdowns under the message box pick the connection and its reasoning effort; the effort is saved for that model, the same one Settings shows, and each reply shows the effort it used. The note button by the clip inserts a custom message's text at the cursor; the messages are named texts kept in the settings' **Custom messages** section. **Summarize** in the chat header condenses the draft's conversation into one new custom message, named on arrival, without touching the draft or the page; a failed one can be retried from the Artifacts pane. Questions get answers without touching the page; a requested change edits a draft, shown at the top of the version list with its changes. Each change is a step, and **Back to here** returns to one. **Commit** saves the draft as a new version with a comment and keeps its chat beside it; **Discard** drops it, and the eraser clears the kept chats. Files dropped on the message box, or added with the clip, go with the message as text.

Other icons share the artifact on the network (desktop; see: [Sharing](#sharing)), open the note and open the page in the browser (desktop).

New artifacts and changes run in the background: closing the window or the tab doesn't stop them. A running one shows in the list, where Cancel stops it; one cut off by a restart shows as interrupted, with Retry to send it again. A reply cut off midway keeps what arrived, folded under its error.

Pages run sandboxed. What a page saves in its browser storage, such as theme or ticked boxes, is kept per artifact in `state.json`, shared by all its versions; the reset button in the toolbar clears it. The clipboard may be refused.

## Sharing

On desktop, Settings → Sharing starts a small web server. Artifacts marked with the share button in their toolbar are listed at the link shown there, view only, with a download button, for any device on the same network while Obsidian runs.

Anyone on the network who has the link can open it, and the connection is not encrypted: use it on networks you trust. **New link** makes the old link stop working.

## Claude links

A claude.ai artifact link loads the page through the signed-in app, so the plugin can't fetch it. Use **Open** in the import window, copy the code there, and paste it in.

## Mobile

On the phone, requests go through Obsidian's own request function, which can't stream: no live output, only the result.

## Development

```
npm run dev     # rebuild on change
npm test        # template, HTML, diff and connection tests
```

The `src/core` files don't depend on Obsidian and are tested with Vitest against a local mock endpoint.
