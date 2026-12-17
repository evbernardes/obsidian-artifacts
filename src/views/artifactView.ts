// One artifact: its page in a sandboxed frame, the changes between versions,
// and a chat that asks a connection for a new version.
import { debounce, type Debouncer, FileSystemAdapter, ItemView, Platform, setIcon, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { type ArtifactMeta, type ArtifactVersion, baseOf } from "../core/artifact";
import { lineDiff } from "../core/diff";
import { frameHtml } from "../core/html";
import { MAX_STATE_CHARS, type PageState, STATE_MESSAGE, stateText } from "../core/pageState";
import type ArtifactsPlugin from "../main";
import { OLD_UPDATE_PROMPT } from "../settings";
import { confirm } from "../ui/pickers";
import { preflight } from "../ui/preflight";
import { errorMessage, ProgressBox } from "../ui/progress";

export const ARTIFACT_VIEW = "artifacts-artifact";

/** The part of the chat that follows this artifact's update job. */
interface JobArea {
  el: HTMLElement;
  request: HTMLElement;
  progress: ProgressBox;
  buttons: HTMLElement;
  send: HTMLButtonElement;
  /** The job and status the buttons were made for. */
  shown: string;
}

type Mode = "page" | "changes" | "compare";
const MODES: Array<[Mode, string]> = [
  ["page", "Page"],
  ["changes", "Changes"],
  ["compare", "Before / after"],
];

const SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";

function isDark(el: HTMLElement): boolean {
  return el.ownerDocument.body.hasClass("theme-dark");
}

export function frame(parent: HTMLElement, html: string, storage?: PageState): HTMLIFrameElement {
  const el = parent.createEl("iframe", { cls: "artifacts-frame" });
  el.setAttribute("sandbox", SANDBOX);
  el.setAttribute("allow", "clipboard-write");
  // the frame's prefers-color-scheme follows this, not the OS setting
  el.style.colorScheme = isDark(parent) ? "dark" : "light";
  el.srcdoc = frameHtml(html, { storage });
  return el;
}

export class ArtifactView extends ItemView {
  /** Shared by every artifact view and kept when switching artifacts. */
  static mode: Mode = "page";
  static chatOpen = false;
  static connectionId = "";

  private path = "";
  private meta: ArtifactMeta | null = null;
  private selected = 0;
  private toolbar!: HTMLElement;
  private body!: HTMLElement;
  private stage!: HTMLElement;
  private chat!: HTMLElement;
  private messages!: HTMLElement;
  private jobArea: JobArea | null = null;
  private renderToken = 0;
  private dark = false;
  private resetButton: HTMLButtonElement | null = null;
  private frames: HTMLIFrameElement[] = [];
  /** What the shown artifact's pages saved, and its pending write to state.json. */
  private pageState: { path: string; items: PageState; save: Debouncer<[], void> } | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: ArtifactsPlugin) {
    super(leaf);
  }

  getViewType() {
    return ARTIFACT_VIEW;
  }

  getDisplayText() {
    return this.meta?.name ?? "Artifact";
  }

  getIcon() {
    return "layout-template";
  }

  getState() {
    return { path: this.path, version: this.selected };
  }

  async setState(state: { path?: string; version?: number; chat?: boolean }, result: ViewStateResult) {
    if (state.path && state.path !== this.path) {
      this.path = state.path;
      this.selected = 0;
      this.dropPageState();
    }
    if (state.version) this.selected = state.version;
    if (state.chat) ArtifactView.chatOpen = true;
    this.refresh();
    await super.setState(state, result);
  }

  async onOpen() {
    this.contentEl.addClass("artifacts-view");
    this.toolbar = this.contentEl.createDiv("artifacts-toolbar");
    this.body = this.contentEl.createDiv("artifacts-body");
    this.stage = this.body.createDiv("artifacts-stage");
    this.chat = this.body.createDiv("artifacts-chat");
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (file.path === this.path) this.refresh();
      }),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (oldPath === this.path) {
          this.path = file.path;
          if (this.pageState?.path === oldPath) this.pageState.path = file.path;
          this.refresh();
        }
      }),
    );
    const observer = new ResizeObserver(() => this.clearStatusBar());
    observer.observe(this.chat);
    this.register(() => observer.disconnect());
    this.registerEvent(this.app.workspace.on("layout-change", () => this.clearStatusBar()));
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        if (isDark(this.contentEl) !== this.dark) {
          this.dark = !this.dark;
          void this.renderStage();
        }
      }),
    );
    this.dark = isDark(this.contentEl);
    this.registerEvent(this.plugin.jobs.on("change", () => this.showJob()));
    this.registerInterval(window.setInterval(() => this.showJob(), 1000));
    this.registerDomEvent(window, "message", (e) => this.onFrameMessage(e));
  }

  async onClose() {
    this.dropPageState();
  }

  /** Writes what is pending and forgets the artifact's state and frames. */
  private dropPageState() {
    this.pageState?.save.run();
    this.pageState = null;
    this.frames = [];
  }

  private async loadPageState(meta: ArtifactMeta): Promise<PageState> {
    try {
      return await this.plugin.store.readState(meta);
    } catch (error) {
      this.plugin.notify(`${meta.name}: state.json is unreadable, starting empty: ${errorMessage(error)}`);
      return {};
    }
  }

  private newPageState(path: string, items: PageState) {
    // the note keeps track of its path if the artifact is renamed before the write
    const note = this.app.vault.getFileByPath(path);
    const write = async () => {
      const meta = note && this.plugin.store.getArtifact(note.path);
      if (!meta) return;
      try {
        await this.plugin.store.writeState(meta, state.items);
      } catch (error) {
        this.plugin.notify(`${meta.name}: saving state.json failed: ${errorMessage(error)}`);
      }
    };
    const state = { path, items, save: debounce(() => void write(), 1000, true) };
    return state;
  }

  private onFrameMessage(event: MessageEvent) {
    const state = this.pageState;
    if (!state || !this.frames.some((f) => f.contentWindow === event.source) || event.data?.type !== STATE_MESSAGE) return;
    const entries = Object.entries(event.data.items ?? {}).filter(([, value]) => typeof value === "string");
    const items = Object.fromEntries(entries) as PageState;
    if (stateText(items).length > MAX_STATE_CHARS) {
      this.plugin.notify(`${this.meta?.name}: the page's state is too large to save`);
      return;
    }
    state.items = items;
    this.updateReset();
    state.save();
  }

  /** Greyed while there is no saved state to clear. */
  private updateReset() {
    if (this.resetButton) this.resetButton.disabled = !Object.keys(this.pageState?.items ?? {}).length;
  }

  private async resetState(meta: ArtifactMeta) {
    if (!(await confirm(this.app, `Reset the saved state of "${meta.name}"?`, "Reset"))) return;
    const state = this.pageState;
    if (!state) return;
    try {
      state.save.cancel();
      await this.plugin.store.clearState(meta);
      state.items = {};
      this.updateReset();
      await this.renderStage();
    } catch (error) {
      this.plugin.notify(`Resetting ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  /** Obsidian's status bar floats over the bottom right of the window: keeps the composer above it. */
  private clearStatusBar() {
    this.chat.style.paddingBottom = "";
    const bar = this.containerEl.ownerDocument.querySelector(".status-bar")?.getBoundingClientRect();
    const chat = this.chat.getBoundingClientRect();
    if (!bar?.height || !chat.height || chat.right <= bar.left) return;
    const overlap = chat.bottom - bar.top;
    if (overlap > 0) this.chat.style.paddingBottom = `${overlap + 8}px`;
  }

  /** Re-reads the note; the metadata cache may not have it yet right after creation. */
  private refresh() {
    if (!this.toolbar) return;
    this.meta = this.plugin.store.getArtifact(this.path);
    const versions = this.meta?.versions ?? [];
    if (!versions.some((v) => v.version === this.selected)) this.selected = versions[versions.length - 1]?.version ?? 0;
    // not in the public API: the tab title and the view header
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
    this.renderToolbar();
    this.renderChat();
    void this.renderStage();
  }

  /** Shows a version about to appear in the note; the metadata cache event reloads the view. */
  select(path: string, version: number) {
    if (path === this.path) this.selected = version;
  }

  private version(): ArtifactVersion | null {
    return this.meta?.versions.find((v) => v.version === this.selected) ?? null;
  }

  private renderToolbar() {
    const bar = this.toolbar;
    bar.empty();
    const meta = this.meta;
    if (!meta) {
      bar.createSpan({ cls: "artifacts-muted", text: this.path ? `Loading ${this.path}…` : "No artifact" });
      return;
    }

    const select = bar.createEl("select", { cls: "dropdown" });
    for (const v of [...meta.versions].reverse()) {
      select.createEl("option", { value: String(v.version), text: `v${v.version} · ${v.request.slice(0, 40)}` });
    }
    select.value = String(this.selected);
    select.addEventListener("change", () => {
      this.selected = Number(select.value);
      this.renderChat();
      void this.renderStage();
    });

    const current = this.version();
    const hasBase = current ? baseOf(meta.versions, current) !== null : false;
    const modes = bar.createDiv("artifacts-segmented");
    for (const [mode, label] of MODES) {
      const button = modes.createEl("button", { text: label });
      button.toggleClass("is-active", ArtifactView.mode === mode);
      if (mode !== "page" && !hasBase) {
        button.disabled = true;
        button.title = "First version";
      }
      button.addEventListener("click", () => {
        ArtifactView.mode = mode;
        this.renderToolbar();
        void this.renderStage();
      });
    }

    bar.createDiv("artifacts-spacer");
    const icon = (name: string, tip: string, onClick: () => void, active = false) => {
      const b = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": tip } });
      setIcon(b, name);
      b.toggleClass("is-active", active);
      b.addEventListener("click", onClick);
      return b;
    };
    icon("message-square", "Chat", () => {
      ArtifactView.chatOpen = !ArtifactView.chatOpen;
      this.renderToolbar();
      this.renderChat();
    }, ArtifactView.chatOpen);
    icon("pencil", "Rename", () => void this.plugin.renameArtifact(meta));
    this.resetButton = icon("rotate-ccw", "Reset page state", () => void this.resetState(meta));
    this.updateReset();
    icon("file-text", "Note", () => void this.app.workspace.openLinkText(meta.path, "", "split"));
    if (Platform.isDesktopApp && this.app.vault.adapter instanceof FileSystemAdapter && current) {
      const full = this.app.vault.adapter.getFullPath(`${meta.folder}/${current.file}`);
      icon("globe", "Open in browser", () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        void require("electron").shell.openPath(full);
      });
    }
  }

  private async renderStage() {
    const token = ++this.renderToken;
    const meta = this.meta;
    const current = this.version();
    if (!meta || !current) {
      this.stage.empty();
      return;
    }
    const base = baseOf(meta.versions, current);
    const mode = base ? ArtifactView.mode : "page";
    try {
      const html = await this.plugin.store.readVersion(meta, current);
      const before = base && mode !== "page" ? await this.plugin.store.readVersion(meta, base) : "";
      const loaded = this.pageState?.path === meta.path ? null : await this.loadPageState(meta);
      if (token !== this.renderToken) return;
      if (loaded) {
        this.pageState?.save.run();
        this.pageState = this.newPageState(meta.path, loaded);
        this.updateReset();
      }
      const storage = this.pageState?.items;
      this.frames = [];
      this.stage.empty();
      this.stage.dataset.mode = mode;
      if (mode === "page") {
        this.frames.push(frame(this.stage, html, storage));
      } else if (mode === "compare") {
        for (const [label, text] of [[`v${base!.version}`, before], [`v${current.version}`, html]]) {
          const pane = this.stage.createDiv("artifacts-compare-pane");
          pane.createDiv({ cls: "artifacts-compare-label", text: label });
          this.frames.push(frame(pane, text, storage));
        }
      } else {
        this.renderDiff(before, html, base!, current);
      }
    } catch (error) {
      if (token !== this.renderToken) return;
      this.stage.empty();
      this.stage.createDiv({ cls: "artifacts-error", text: errorMessage(error) });
    }
  }

  private renderDiff(before: string, after: string, base: ArtifactVersion, current: ArtifactVersion) {
    const diff = lineDiff(before, after);
    const wrap = this.stage.createDiv("artifacts-diff");
    wrap.createDiv({
      cls: "artifacts-diff-summary",
      text: `v${base.version} → v${current.version} · +${diff.added} −${diff.removed} lines`,
    });
    if (!diff.lines.length) {
      wrap.createDiv({ cls: "artifacts-muted", text: "No changes" });
      return;
    }
    const pre = wrap.createEl("pre");
    for (const line of diff.lines) {
      const cls = { "@": "is-hunk", "+": "is-added", "-": "is-removed", " ": "" }[line.kind];
      pre.createDiv({ cls: `artifacts-diff-line ${cls}`, text: line.kind === "@" ? line.text : `${line.kind} ${line.text}` });
    }
  }

  private renderChat() {
    const chat = this.chat;
    chat.toggle(ArtifactView.chatOpen && !!this.meta);
    if (!ArtifactView.chatOpen || !this.meta) return;
    chat.empty();
    this.messages = chat.createDiv("artifacts-messages");
    this.renderMessages();
    const area = chat.createDiv();
    const asked = area.createDiv("artifacts-muted");
    const progress = new ProgressBox(area);
    const buttons = area.createDiv("artifacts-footer");

    const composer = chat.createDiv("artifacts-composer");
    const input = composer.createEl("textarea", { attr: { placeholder: `Change for v${this.selected}`, rows: "3" } });
    const row = composer.createDiv("artifacts-composer-row");
    const connections = this.plugin.settings.connections;
    const select = row.createEl("select", { cls: "dropdown" });
    for (const c of connections) select.createEl("option", { value: c.id, text: c.name });
    const preferred = connections.find((c) => c.id === ArtifactView.connectionId) ?? this.plugin.defaultConnection();
    if (preferred) select.value = preferred.id;
    select.addEventListener("change", () => (ArtifactView.connectionId = select.value));
    row.createDiv("artifacts-spacer");
    const send = row.createEl("button", { cls: "mod-cta", text: "Send" });

    const run = async () => {
      const job = this.plugin.jobs.byTarget(this.path);
      if (job?.record.status === "running") {
        await this.plugin.jobs.cancel(job.record.id);
        return;
      }
      const request = input.value.trim();
      if (!request || send.disabled) return;
      send.disabled = true;
      try {
        await this.update(request, select.value, () => (input.value = ""));
      } finally {
        send.disabled = false;
      }
    };
    send.addEventListener("click", run);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void run();
      }
    });
    this.jobArea = { el: area, request: asked, progress, buttons, send, shown: "" };
    area.hide();
    this.showJob();
  }

  private showJob() {
    const area = this.jobArea;
    if (!area) return;
    const { jobs } = this.plugin;
    const job = jobs.byTarget(this.path);
    const shown = job ? `${job.record.id} ${job.record.status}` : "";
    const running = job?.record.status === "running";
    // a finished reply is drawn once, so reading its output isn't interrupted
    if (job && (running || shown !== area.shown)) area.progress.follow(job);
    if (shown === area.shown) return;
    area.shown = shown;
    area.el.toggle(!!job);
    area.send.setText(running ? "Stop" : "Send");
    area.buttons.empty();
    if (!job) return;
    const { id, request } = job.record;
    area.request.setText(`Updating: ${request}`);
    area.buttons.toggle(!running);
    if (running) return;
    area.buttons.createDiv("artifacts-spacer");
    area.buttons.createEl("button", { text: "Retry" }).addEventListener("click", () => void jobs.retry(id));
    area.buttons.createEl("button", { text: "Dismiss" }).addEventListener("click", () => void jobs.dismiss(id));
  }

  private renderMessages() {
    const meta = this.meta;
    if (!meta || !this.messages) return;
    this.messages.empty();
    for (const v of meta.versions) {
      const item = this.messages.createDiv("artifacts-message");
      item.toggleClass("is-selected", v.version === this.selected);
      item.createDiv({ cls: "artifacts-message-text", text: v.request || "—" });
      const details = [`v${v.version}`];
      if (v.base !== undefined) details.push(`from v${v.base}`);
      if (v.model) details.push(v.model);
      if (v.seconds !== undefined) details.push(`${v.seconds} s`);
      item.createDiv({ cls: "artifacts-message-meta", text: details.join(" · ") });
      item.addEventListener("click", () => {
        this.selected = v.version;
        this.renderToolbar();
        this.renderChat();
        void this.renderStage();
      });
    }
    this.messages.scrollTop = this.messages.scrollHeight;
  }

  private async update(request: string, connectionId: string, sent: () => void) {
    const meta = this.meta;
    const base = this.version();
    if (!meta || !base) return;
    const ready = await preflight(this.plugin, connectionId);
    if (!ready) return;
    // the file keeps track of its path if the artifact is renamed meanwhile
    const note = this.app.vault.getFileByPath(meta.path);
    const html = await this.plugin.store.readVersion(meta, base);
    await this.plugin.jobs.start(
      {
        kind: "update",
        title: meta.name,
        connectionId: ready.connection.id,
        messages: [
          { role: "system", content: OLD_UPDATE_PROMPT },
          { role: "user", content: `Current page (v${base.version}):\n\n\`\`\`html\n${html}\n\`\`\`\n\nChange: ${request}` },
        ],
        target: note?.path ?? meta.path,
        base: base.version,
        request,
      },
      ready,
    );
    sent();
  }
}
