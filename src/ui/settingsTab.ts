import { type App, type ExtraButtonComponent, PluginSettingTab, SecretComponent, Setting, setIcon } from "obsidian";
import { chat, checkConnection, checkEfforts, type Connection, listModelInfo, type ModelInfo, setEffort } from "../core/connection";
import { uniqueName } from "../core/artifact";
import { pipelineNameProblem, pipelineReady, type PipelineStepText } from "../core/template";
import type ArtifactsPlugin from "../main";
import type { Sharing } from "../share";
import { DEFAULT_GENERATION_PROMPT, DEFAULT_CHAT_PROMPT, type PipelineDef, newConnection } from "../settings";
import { fillEfforts } from "./effort";
import { ModelInfoModal } from "./modelInfo";
import { confirm } from "./pickers";
import { errorMessage } from "./progress";

export class ArtifactsSettingTab extends PluginSettingTab {
  /** Models listed per connection id, kept while the tab is open. */
  private models = new Map<string, ModelInfo[]>();
  /** The section tab shown; kept for the session. */
  private tab = 0;
  private fillDefaultPipeline = () => {};
  /** The connection and pipeline boxes left open, so redrawing the tab keeps them. */
  private opened = new Set<object>();

  constructor(app: App, private plugin: ArtifactsPlugin) {
    super(app, plugin);
  }

  display() {
    const { containerEl, plugin } = this;
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    containerEl.addClass("artifacts-settings");
    const save = () => void plugin.saveSettings();

    const sections: { label: string; render: (panel: HTMLElement) => void }[] = [
      { label: "General", render: (p) => this.general(p, save) },
      { label: "Connections", render: (p) => this.connections(p, save) },
      { label: "Instructions", render: (p) => this.instructions(p) },
      { label: "Custom messages", render: (p) => this.customMessages(p) },
      { label: "Pipelines", render: (p) => this.pipelines(p) },
    ];
    if (plugin.sharing) sections.push({ label: "Sharing", render: (p) => this.sharing(p, plugin.sharing!) });

    const tabBar = containerEl.createDiv("artifacts-tabs");
    const panels = sections.map(() => containerEl.createDiv("artifacts-panel"));
    const buttons = sections.map((s, i) => tabBar.createEl("button", { cls: "artifacts-tab", text: s.label }));
    const show = (i: number) => {
      this.tab = i;
      panels.forEach((panel, j) => panel.toggleClass("is-active", i === j));
      buttons.forEach((button, j) => button.toggleClass("is-active", i === j));
    };
    buttons.forEach((button, i) => button.addEventListener("click", () => show(i)));
    sections.forEach((s, i) => s.render(panels[i]));
    show(Math.min(this.tab, sections.length - 1));
    containerEl.scrollTop = scroll;
  }

  /** A box for a connection or a pipeline, folded unless it was left open. */
  private box(parent: HTMLElement, item: object): HTMLDetailsElement {
    const box = parent.createEl("details", { cls: "artifacts-connection" });
    box.open = this.opened.has(item);
    box.addEventListener("toggle", () => (box.open ? this.opened.add(item) : this.opened.delete(item)));
    return box;
  }

  private general(el: HTMLElement, save: () => void) {
    const settings = this.plugin.settings;
    new Setting(el).setName("Folders").setHeading();
    new Setting(el).setName("Artifacts").addText((t) =>
      t.setPlaceholder("Artifacts").setValue(settings.artifactsFolder).onChange((v) => {
        settings.artifactsFolder = v.trim();
        save();
      }),
    );
    new Setting(el).setName("Templates").addText((t) =>
      t.setPlaceholder("Artifacts/Templates").setValue(settings.templatesFolder).onChange((v) => {
        settings.templatesFolder = v.trim();
        save();
      }),
    ).addButton((b) =>
      b.setButtonText("Add default templates").onClick(async () => {
        try {
          const added = await this.plugin.store.addDefaultTemplates();
          this.plugin.notify(added.length ? `Added: ${added.join(", ")}` : "All default templates are there");
        } catch (error) {
          this.plugin.notify(`Adding templates failed: ${errorMessage(error)}`);
        }
      }),
    );
  }

  private connections(el: HTMLElement, save: () => void) {
    const settings = this.plugin.settings;
    new Setting(el).setName("Default").addDropdown((d) => {
      for (const c of settings.connections) d.addOption(c.id, c.name);
      if (!settings.connections.length) d.addOption("", "—");
      d.setValue(this.plugin.defaultConnection()?.id ?? "").onChange((v) => {
        settings.defaultConnection = v;
        save();
      });
    }).addButton((b) =>
      b.setButtonText("Add connection").onClick(() => {
        const conn = newConnection();
        settings.connections.push(conn);
        this.opened.add(conn);
        if (!settings.defaultConnection) settings.defaultConnection = conn.id;
        save();
        this.display();
      }),
    );
    for (const conn of settings.connections) this.connection(el, conn);
  }

  private instructions(el: HTMLElement) {
    this.prompt(el, "New artifact", "generationPrompt", DEFAULT_GENERATION_PROMPT);
    this.prompt(el, "Chat", "chatPrompt", DEFAULT_CHAT_PROMPT);
  }

  /** Reusable build pipelines: the default, then one collapsible box per pipeline with its steps. */
  private pipelines(el: HTMLElement) {
    const settings = this.plugin.settings;
    const save = () => void this.plugin.saveSettings();
    new Setting(el).setName("Default pipeline").addDropdown((d) => {
      this.fillDefaultPipeline = () => {
        d.selectEl.empty();
        d.addOption("", "No pipeline");
        for (const p of settings.pipelines) if (pipelineReady(p.steps) || p.name === settings.defaultPipeline) d.addOption(p.name, p.name);
        d.setValue(settings.defaultPipeline);
      };
      this.fillDefaultPipeline();
      d.onChange((v) => {
        settings.defaultPipeline = v;
        save();
        this.display();
      });
    });
    for (const p of settings.pipelines) this.pipelineBox(el, p);
    el.createEl("button", { cls: "artifacts-add", text: "+ Pipeline" }).addEventListener("click", () => {
      const added: PipelineDef = { name: uniqueName("New pipeline", (n) => settings.pipelines.some((p) => p.name === n)), steps: [] };
      settings.pipelines.push(added);
      this.opened.add(added);
      save();
      this.display();
    });
  }

  /** One saved pipeline, collapsed by default: rename, reorder and edit its steps, or delete it. */
  private pipelineBox(el: HTMLElement, p: PipelineDef) {
    const settings = this.plugin.settings;
    const save = () => {
      retitle();
      this.fillDefaultPipeline();
      void this.plugin.saveSettings();
    };
    const box = this.box(el, p);
    const summary = box.createEl("summary");
    const title = summary.createSpan();
    const retitle = () => title.setText(p.name + (settings.defaultPipeline === p.name ? " (default)" : "") + (pipelineReady(p.steps) ? "" : " · incomplete"));
    retitle();
    const del = summary.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Delete" } });
    setIcon(del, "trash-2");
    const usedBy = () => {
      const names = this.plugin.store.templatesUsing(p.name);
      return names.length ? ` Used by: ${names.join(", ")}.` : "";
    };
    del.addEventListener("click", async (e) => {
      e.preventDefault();
      const wasDefault = settings.defaultPipeline === p.name ? " The default becomes No pipeline." : "";
      if (!(await confirm(this.app, `Delete the pipeline "${p.name}"?${wasDefault}${usedBy()}`, "Delete"))) return;
      settings.pipelines = settings.pipelines.filter((x) => x !== p);
      if (settings.defaultPipeline === p.name) settings.defaultPipeline = "";
      save();
      this.display();
    });
    new Setting(box).setName("Name").addText((t) => {
      t.setPlaceholder("Name").setValue(p.name);
      // on leaving the field, so templates aren't checked against half a name
      t.inputEl.addEventListener("change", () => {
        const name = t.getValue().trim();
        if (name === p.name) return;
        const problem = pipelineNameProblem(name, settings.pipelines.filter((x) => x !== p).map((x) => x.name));
        if (problem) {
          this.plugin.notify(problem);
          t.setValue(p.name);
          return;
        }
        const used = usedBy();
        if (used) this.plugin.notify(`Renamed "${p.name}" to "${name}": pick it again in the templates.${used}`);
        if (settings.defaultPipeline === p.name) settings.defaultPipeline = name;
        p.name = name;
        save();
        this.display();
      });
    });
    const list = box.createDiv();
    const stepRow = (s: PipelineStepText, i: number) => {
      const div = list.createDiv("artifacts-custom-row");
      const name = div.createEl("input", { type: "text", attr: { placeholder: "Step name" } });
      const prompt = div.createEl("textarea", { attr: { placeholder: "Step prompt", rows: "2" } });
      name.value = s.name;
      prompt.value = s.prompt;
      name.addEventListener("input", () => {
        s.name = name.value;
        save();
      });
      prompt.addEventListener("input", () => {
        s.prompt = prompt.value;
        save();
      });
      const buttons = div.createEl("span");
      const icon = (iconName: string, label: string, onClick: () => void, disabled = false) => {
        const b = buttons.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
        setIcon(b, iconName);
        b.disabled = disabled;
        b.addEventListener("click", onClick);
      };
      icon("arrow-up", "Move up", () => {
        p.steps.splice(i, 1);
        p.steps.splice(i - 1, 0, s);
        save();
        this.display();
      }, i === 0);
      icon("arrow-down", "Move down", () => {
        p.steps.splice(i, 1);
        p.steps.splice(i + 1, 0, s);
        save();
        this.display();
      }, i === p.steps.length - 1);
      icon("trash-2", "Remove", () => {
        p.steps.splice(i, 1);
        save();
        this.display();
      });
      const htmlLabel = buttons.createEl("label", { cls: "artifacts-check", attr: { title: "This step may produce the HTML page" } });
      const htmlCb = htmlLabel.createEl("input", { type: "checkbox" });
      htmlCb.checked = s.html === true;
      htmlCb.addEventListener("change", () => {
        if (htmlCb.checked) s.html = true;
        else delete s.html;
        save();
      });
      htmlLabel.createSpan({ text: "HTML" });
    };
    p.steps.forEach((s, i) => stepRow(s, i));
    box.createEl("button", { cls: "artifacts-add", text: "+ Step" }).addEventListener("click", () => {
      p.steps.push({ name: `Step ${p.steps.length + 1}`, prompt: "" });
      save();
      this.display();
    });
  }

  /** Reusable chat messages: name and text rows, as the form's custom rows. */
  private customMessages(el: HTMLElement) {
    const settings = this.plugin.settings;
    const save = () => void this.plugin.saveSettings();
    const list = el.createDiv();
    const row = (item: { name: string; text: string }) => {
      const div = list.createDiv("artifacts-custom-row");
      const name = div.createEl("input", { type: "text", attr: { placeholder: "Name" } });
      const text = div.createEl("textarea", { attr: { placeholder: "Text", rows: "2" } });
      name.value = item.name;
      text.value = item.text;
      name.addEventListener("input", () => {
        item.name = name.value;
        save();
      });
      text.addEventListener("input", () => {
        item.text = text.value;
        save();
      });
      const remove = div.createEl("button", { text: "×", attr: { "aria-label": "Remove" } });
      remove.addEventListener("click", () => {
        settings.customMessages = settings.customMessages.filter((x) => x !== item);
        div.remove();
        save();
      });
    };
    for (const item of settings.customMessages) row(item);
    el.createEl("button", { cls: "artifacts-add", text: "+ Message" }).addEventListener("click", () => {
      const item = { name: "", text: "" };
      settings.customMessages.push(item);
      row(item);
      save();
    });
  }

  private sharing(el: HTMLElement, sharing: Sharing) {
    // drawn again after each change: a failed start turns the server off
    const apply = (change: Promise<void>) => void change.then(() => this.display());
    new Setting(el).setName("Sharing").setHeading();
    new Setting(el).setName("Server").addToggle((t) =>
      t.setValue(sharing.settings.enabled).onChange((v) => apply(sharing.setEnabled(v))),
    );
    new Setting(el).setName("Port").addText((t) => {
      t.inputEl.type = "number";
      t.setValue(String(sharing.settings.port));
      // on leaving the field, so a half-typed port doesn't restart the server
      t.inputEl.addEventListener("change", () => {
        const port = Math.floor(Number(t.getValue()));
        if (port >= 1 && port <= 65535) apply(sharing.setPort(port));
        else t.setValue(String(sharing.settings.port));
      });
    });
    const link = new Setting(el).setName("Link");
    const links = sharing.running ? sharing.links() : [];
    if (!links.length) link.descEl.createSpan({ cls: "artifacts-muted", text: "Off" });
    for (const url of links) link.descEl.createDiv({ text: url });
    link
      .addButton((b) => b.setButtonText("Copy").setDisabled(!links.length).onClick(() => void sharing.copy(sharing.link())))
      .addButton((b) => b.setButtonText("New link").setDisabled(!links.length).onClick(() => apply(sharing.newLink())));
  }

  private prompt(el: HTMLElement, name: string, key: "generationPrompt" | "chatPrompt", fallback: string) {
    const settings = this.plugin.settings;
    let reset: HTMLButtonElement;
    new Setting(el)
      .setName(name)
      .setClass("artifacts-setting-prompt")
      .addTextArea((t) => {
        t.inputEl.rows = 7;
        t.setValue(settings[key]).onChange((v) => {
          settings[key] = v;
          reset.disabled = v === fallback;
          void this.plugin.saveSettings();
        });
      })
      .addButton((b) => {
        reset = b.buttonEl;
        b.setButtonText("Reset").setDisabled(settings[key] === fallback).onClick(() => {
          settings[key] = fallback;
          void this.plugin.saveSettings();
          this.display();
        });
      });
  }

  private connection(parent: HTMLElement, conn: Connection) {
    const { plugin } = this;
    const save = () => void plugin.saveSettings();
    const isDefault = plugin.defaultConnection()?.id === conn.id;
    const box = this.box(parent, conn);

    const summary = box.createEl("summary");
    const title = summary.createSpan();
    const retitle = () => title.setText(conn.name + (isDefault ? " (default)" : ""));
    retitle();
    const test = summary.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Test" } });
    setIcon(test, "play");
    const del = summary.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Delete" } });
    setIcon(del, "trash-2");

    const status = box.createDiv("artifacts-connection-status");
    const show = (text: string, ok: boolean) => {
      status.setText(text);
      status.toggleClass("artifacts-error-text", !ok);
    };
    test.addEventListener("click", (e) => {
      e.preventDefault();
      test.disabled = true;
      show("Testing…", true);
      void (async () => {
        try {
          const apiKey = plugin.apiKey(conn);
          await checkConnection(conn, apiKey, plugin.http());
          const result = await chat(conn, apiKey, [{ role: "user", content: "Say hello in one short sentence." }], plugin.http());
          show(`OK · ${result.seconds.toFixed(1)} s · ${result.content.trim().slice(0, 120)}`, true);
        } catch (error) {
          show(errorMessage(error), false);
        } finally {
          test.disabled = false;
        }
      })();
    });
    del.addEventListener("click", (e) => {
      e.preventDefault();
      plugin.settings.connections = plugin.settings.connections.filter((c) => c !== conn);
      if (plugin.settings.defaultConnection === conn.id) plugin.settings.defaultConnection = plugin.settings.connections[0]?.id ?? "";
      save();
      this.display();
    });

    new Setting(box).setName("Name").addText((t) =>
      t.setValue(conn.name).onChange((v) => {
        conn.name = v.trim() || "Connection";
        retitle();
        save();
      }),
    );
    new Setting(box).setName("URL").addText((t) =>
      t.setPlaceholder("http://localhost:8000/v1").setValue(conn.baseUrl).onChange((v) => {
        conn.baseUrl = v.trim();
        save();
      }),
    );
    new Setting(box).setName("API key").addComponent((el) =>
      new SecretComponent(this.app, el).setValue(conn.apiKeySecret).onChange((v) => {
        conn.apiKeySecret = v ?? "";
        save();
      }),
    );

    const modelSetting = new Setting(box).setName("Model");
    let infoButton: ExtraButtonComponent | null = null;
    let effortSelect: HTMLSelectElement | null = null;
    modelSetting.addText((t) =>
      t.setValue(conn.model).onChange((v) => {
        conn.model = v.trim();
        infoButton?.setDisabled(!conn.model);
        if (effortSelect) fillEfforts(effortSelect, conn);
        save();
      }),
    );
    const listed = this.models.get(conn.id);
    if (listed?.length) {
      modelSetting.addDropdown((d) => {
        d.addOption("", "Pick…");
        for (const m of listed) d.addOption(m.id, m.id);
        d.onChange((v) => {
          if (!v) return;
          conn.model = v;
          save();
          this.display();
        });
      });
    }
    modelSetting.addButton((b) =>
      b.setButtonText("Models").onClick(async () => {
        b.setDisabled(true);
        try {
          const models = await listModelInfo(conn, plugin.apiKey(conn), plugin.http());
          this.models.set(conn.id, models);
          this.display();
        } catch (error) {
          show(errorMessage(error), false);
          b.setDisabled(false);
        }
      }),
    );
    modelSetting.addExtraButton((b) => {
      infoButton = b;
      b.setIcon("info").setTooltip("Model details").setDisabled(!conn.model).onClick(() => {
        const load = async () => {
          let models = this.models.get(conn.id);
          if (!models) {
            models = await listModelInfo(conn, plugin.apiKey(conn), plugin.http());
            this.models.set(conn.id, models);
          }
          return models;
        };
        new ModelInfoModal(this.app, conn.name, conn.model, load).open();
      });
    });

    new Setting(box).setName("Reasoning")
      .addDropdown((d) => {
        effortSelect = d.selectEl;
        fillEfforts(d.selectEl, conn);
        d.onChange((v) => {
          setEffort(conn, v);
          save();
        });
      })
      .addButton((b) => {
        const checked = conn.perModel[conn.model]?.checked;
        b.setButtonText("Check").setTooltip(checked ? `Checked ${checked.slice(0, 10)}` : "Not checked").setDisabled(!conn.model).onClick(async () => {
          b.setDisabled(true);
          show("Checking reasoning efforts…", true);
          try {
            const refused = await checkEfforts(conn, plugin.apiKey(conn), plugin.http());
            const entry = (conn.perModel[conn.model] ??= { effort: "" });
            Object.assign(entry, { refused, checked: new Date().toISOString() });
            save();
            if (effortSelect) fillEfforts(effortSelect, conn);
            const names = Object.keys(refused);
            show(`${conn.model}: ${names.length ? `refused ${names.join(", ")}` : "all accepted"}`, true);
          } catch (error) {
            show(errorMessage(error), false);
          }
          b.setDisabled(false);
        });
      });
    new Setting(box).setName("Max tokens").addText((t) => {
      t.inputEl.type = "number";
      t.setPlaceholder("Endpoint default").setValue(conn.maxTokens > 0 ? String(conn.maxTokens) : "").onChange((v) => {
        conn.maxTokens = Math.max(0, Math.floor(Number(v) || 0));
        save();
      });
    });
    new Setting(box).setName("Timeout (s)").addText((t) => {
      t.inputEl.type = "number";
      t.setValue(String(conn.timeoutSeconds)).onChange((v) => {
        conn.timeoutSeconds = Math.max(5, Number(v) || 300);
        save();
      });
    });
  }
}
