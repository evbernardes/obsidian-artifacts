// Before a run: check that the connection answers and offers its model,
// and if not, offer the other connections or the endpoint's other models.
import { type App, Modal, Setting } from "obsidian";
import { checkConnection, type Connection, ConnectionError } from "../core/connection";
import type ArtifactsPlugin from "../main";

export interface Ready {
  connection: Connection;
  apiKey: string;
}

function problemText(error: unknown): string {
  if (error instanceof ConnectionError) return error.message;
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** The connection to use, checked, or null when the user cancels. */
export async function preflight(plugin: ArtifactsPlugin, preferredId?: string): Promise<Ready | null> {
  const connections = plugin.settings.connections;
  if (!connections.length) {
    plugin.notify("Add a connection in the Artifacts settings first");
    plugin.openSettings();
    return null;
  }
  const first = connections.find((c) => c.id === preferredId) ?? plugin.defaultConnection() ?? connections[0];
  const apiKey = plugin.apiKey(first);
  try {
    await checkConnection(first, apiKey, plugin.http());
    return { connection: first, apiKey };
  } catch (error) {
    return new ConnectionProblemModal(plugin.app, plugin, first, error).choose();
  }
}

class ConnectionProblemModal extends Modal {
  private resolve: (value: Ready | null) => void = () => {};
  private done = false;

  constructor(app: App, private plugin: ArtifactsPlugin, private failed: Connection, private error: unknown) {
    super(app);
  }

  choose(): Promise<Ready | null> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      this.open();
    });
  }

  private finish(value: Ready | null) {
    if (this.done) return;
    this.done = true;
    this.resolve(value);
    this.close();
  }

  onClose() {
    this.finish(null);
    this.contentEl.empty();
  }

  onOpen() {
    const { contentEl } = this;
    this.modalEl.addClass("artifacts-modal");
    this.setTitle("Connection problem");
    contentEl.createDiv({ cls: "artifacts-error", text: problemText(this.error) });

    if (this.error instanceof ConnectionError && this.error.kind === "no_model" && this.error.models.length) {
      let model = this.error.models[0];
      new Setting(contentEl)
        .setName(`Other model on ${this.failed.name}`)
        .addDropdown((d) => {
          for (const m of (this.error as ConnectionError).models) d.addOption(m, m);
          d.onChange((v) => (model = v));
        })
        .addButton((b) =>
          b.setButtonText("Use").onClick(() => {
            this.finish({ connection: { ...this.failed, model }, apiKey: this.plugin.apiKey(this.failed) });
          }),
        );
    }

    const others = this.plugin.settings.connections.filter((c) => c.id !== this.failed.id);
    if (others.length) contentEl.createEl("h4", { text: "Other connections" });
    for (const conn of others) {
      const row = new Setting(contentEl).setName(conn.name).setDesc(`${conn.model} · checking…`);
      row.addButton((b) => {
        b.setButtonText("Use").setDisabled(true);
        const apiKey = this.plugin.apiKey(conn);
        checkConnection(conn, apiKey, this.plugin.http()).then(
          () => {
            row.setDesc(`${conn.model} · ready`);
            b.setDisabled(false).setCta().onClick(() => this.finish({ connection: conn, apiKey }));
          },
          (error) => {
            row.setDesc(problemText(error));
            row.descEl.addClass("artifacts-error-text");
          },
        );
      });
    }

    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Settings").onClick(() => {
        this.finish(null);
        this.plugin.openSettings();
      }))
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.finish(null)));
  }
}
