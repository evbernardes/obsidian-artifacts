// Sharing on the local network: the server's settings, kept per device, and
// the status bar item shown while it runs. Desktop only.
import { type ArtifactMeta, headOf } from "./core/artifact";
import { lanAddresses, newToken, type SharedItem, ShareServer, type ShareSource } from "./core/shareServer";
import type ArtifactsPlugin from "./main";
import { errorMessage } from "./ui/progress";

export interface ShareSettings {
  enabled: boolean;
  port: number;
  token: string;
}

const KEY = "artifacts-share";
const DEFAULT_SHARE: ShareSettings = { enabled: false, port: 8790, token: "" };

export class Sharing {
  settings: ShareSettings;
  private server: ShareServer;
  private status: HTMLElement;

  constructor(private plugin: ArtifactsPlugin) {
    this.settings = { ...DEFAULT_SHARE, ...(plugin.app.loadLocalStorage(KEY) as Partial<ShareSettings> | null) };
    const source: ShareSource = {
      list: () => this.shared().map((m) => this.item(m)),
      read: async (id) => {
        const meta = this.shared().find((m) => this.item(m).id === id);
        const head = meta && headOf(meta.versions, meta.head);
        return meta && head ? plugin.store.readVersion(meta, head) : null;
      },
    };
    this.server = new ShareServer(source);
    this.status = plugin.addStatusBarItem();
    this.status.addClass("mod-clickable");
    this.status.setText("Sharing");
    this.status.setAttribute("aria-label", "Copy the link");
    this.status.setAttribute("data-tooltip-position", "top");
    this.status.addEventListener("click", () => void this.copy(this.link()));
    this.status.hide();
  }

  get running(): boolean {
    return this.server.running;
  }

  private shared(): ArtifactMeta[] {
    return this.plugin.store.listArtifacts().filter((m) => m.shared);
  }

  /** Known by its note's path under the artifacts folder. */
  private item(meta: ArtifactMeta): SharedItem {
    // shared artifacts have at least one version
    const head = headOf(meta.versions, meta.head)!;
    return {
      id: meta.path.slice(this.plugin.store.artifactsFolder.length + 1).replace(/\.md$/, ""),
      name: meta.name,
      version: head.version,
      updated: head.created || meta.created,
    };
  }

  /** One link per address of this computer. */
  links(): string[] {
    const addresses = lanAddresses();
    return (addresses.length ? addresses : ["127.0.0.1"]).map((a) => `http://${a}:${this.server.port}/${this.settings.token}/`);
  }

  link(): string {
    return this.links()[0];
  }

  async copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      this.plugin.notify("Link copied");
    } catch (error) {
      this.plugin.notify(`Copying the link failed: ${errorMessage(error)}`);
    }
  }

  private save() {
    this.plugin.app.saveLocalStorage(KEY, this.settings);
  }

  async start() {
    if (!this.settings.token) this.settings.token = newToken();
    try {
      await this.server.start(this.settings.port, this.settings.token);
      this.status.show();
    } catch (error) {
      this.settings.enabled = false;
      this.status.hide();
      this.plugin.notify(`Sharing: ${errorMessage(error)}`);
    }
    this.save();
  }

  async stop() {
    this.status.hide();
    await this.server.stop();
  }

  async setEnabled(on: boolean) {
    this.settings.enabled = on;
    this.save();
    if (on) await this.start();
    else await this.stop();
  }

  async setPort(port: number) {
    this.settings.port = port;
    this.save();
    if (this.running) await this.start();
  }

  /** The old links stop working. */
  async newLink() {
    this.settings.token = newToken();
    this.save();
    if (this.running) await this.start();
  }
}
