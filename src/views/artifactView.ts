// One artifact: its page in a sandboxed frame, the changes between versions,
// and a chat that works on a draft of the next version.
import {
  Component,
  debounce,
  type Debouncer,
  FileSystemAdapter,
  ItemView,
  Menu,
  Platform,
  setIcon,
  type TFile,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import { type ArtifactMeta, type ArtifactVersion, baseOf, headOf, nextVersion } from "../core/artifact";
import { buildSummaryMessages, type Attachment, type Draft, type Turn } from "../core/chat";
import { lineDiff } from "../core/diff";
import { type Connection, setEffort } from "../core/connection";
import { frameHtml, SCROLL_MESSAGE, ZOOM_MESSAGE } from "../core/html";
import { MAX_STATE_CHARS, type PageState, STATE_MESSAGE, stateText } from "../core/pageState";
import { clipText } from "../core/template";
import { chatMessages, type Job } from "../jobs";
import type ArtifactsPlugin from "../main";
import { fileChip, renderFailure, renderLive, renderTurn, type TurnAction } from "../ui/chatView";
import { fillEfforts } from "../ui/effort";
import { askText, confirm, pick } from "../ui/pickers";
import { preflight } from "../ui/preflight";
import { errorMessage } from "../ui/progress";
import { chooseFile, dropFiles, SOURCE_EXTENSIONS, textOf, textOfVaultFile } from "../ui/source";

export const ARTIFACT_VIEW = "artifacts-artifact";

/** Characters kept from a file added to a message. */
const MAX_FILE_CHARS = 200_000;

type Mode = "page" | "changes" | "compare";
type DiffMode = Extract<Mode, "changes" | "compare">;

/** The chat panel's default size in px, before it is dragged. */
const CHAT_SIZE_DEFAULT = 320;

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
  el.style.zoom = String(ArtifactView.zoom);
  el.srcdoc = frameHtml(html, { storage });
  return el;
}

export class ArtifactView extends ItemView {
  /** Shared by every artifact view and kept when switching artifacts. */
  static mode: Mode = "page";
  /** The diff view the ± button returns to from the page view. */
  static diffMode: DiffMode = "changes";
  static zoom = 1;
  /** Before and after scroll together. */
  static syncScroll = true;
  static chatOpen = false;
  /** The chat panel's width (wide layout) or height (narrow), in px. */
  static chatSize = CHAT_SIZE_DEFAULT;
  static connectionId = "";

  private path = "";
  private meta: ArtifactMeta | null = null;
  private selected = 0;
  private toolbar!: HTMLElement;
  private body!: HTMLElement;
  private stage!: HTMLElement;
  /** The drag handle between the stage and the chat. */
  private grip!: HTMLElement;
  private chat!: HTMLElement;
  private header: HTMLElement | null = null;
  private messages!: HTMLElement;
  private input: HTMLTextAreaElement | null = null;
  private chips: HTMLElement | null = null;
  private pickers: HTMLElement | null = null;
  private messageButton: HTMLButtonElement | null = null;
  private sendButton: HTMLButtonElement | null = null;
  private draft: Draft | null = null;
  /** The stage shows the draft rather than the selected version. */
  private viewingDraft = false;
  /** The steps last loaded, to show a new one; null before the first load. */
  private draftSteps: number | null = null;
  /** The committed chats, by version. */
  private logs = new Map<number, Turn[]>();
  private draftToken = 0;
  /** The composer's content, kept over re-renders. */
  private typed = "";
  /** The custom message the composer's text was inserted from, until edited or sent. */
  private snippet = "";
  /** Whether the header was drawn while a summary was being made. */
  private shownSummarizing = false;
  private attached: Attachment[] = [];
  /** True from Send until the job starts. */
  private sending = false;
  /** The bubble of the reply now arriving. */
  private live: HTMLElement | null = null;
  /** The job and status the messages were drawn for. */
  private shownJob = "";
  /** Owns what the rendered messages loaded. */
  private rendered: Component | null = null;
  private renderToken = 0;
  private dark = false;
  private resetButton: HTMLButtonElement | null = null;
  private frames: HTMLIFrameElement[] = [];
  /** The zoom control's parts, to update them without rebuilding the toolbar. */
  private zoomMinus: HTMLButtonElement | null = null;
  private zoomLabel: HTMLElement | null = null;
  private zoomPlus: HTMLButtonElement | null = null;
  /** Wheel delta not yet large enough for a zoom step, so trackpads zoom smoothly. */
  private zoomDelta = 0;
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
      this.draft = null;
      this.viewingDraft = false;
      this.draftSteps = null;
      this.logs = new Map();
      this.typed = "";
      this.attached = [];
      this.dropPageState();
    }
    if (state.version) this.selected = state.version;
    if (state.chat) ArtifactView.chatOpen = true;
    this.refresh();
    await super.setState(state, result);
  }

  async onOpen() {
    this.contentEl.addClass("artifacts-view");
    // the plugin toolbar replaces Obsidian's view header: the ⋮ menu moves into it
    this.containerEl.addClass("artifacts-leaf");
    this.toolbar = this.contentEl.createDiv("artifacts-toolbar");
    this.body = this.contentEl.createDiv("artifacts-body");
    this.stage = this.body.createDiv("artifacts-stage");
    this.grip = this.body.createDiv("artifacts-grip");
    this.chat = this.body.createDiv("artifacts-chat");
    this.applyChatSize();
    this.registerDomEvent(this.grip, "pointerdown", (e) => this.startChatDrag(e));
    this.registerDomEvent(this.grip, "dblclick", () => {
      ArtifactView.chatSize = CHAT_SIZE_DEFAULT;
      this.applyChatSize();
    });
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
    // ctrl+wheel outside the frames (the compare labels, the diff) zooms the same way;
    // over a frame the page's own script forwards it, see ZOOM_SCRIPT
    this.registerDomEvent(
      this.contentEl,
      "wheel",
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          this.zoomWheel(e.deltaY);
        }
      },
      { capture: true, passive: false },
    );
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
    if (!this.frames.some((f) => f.contentWindow === event.source)) return;
    if (event.data?.type === ZOOM_MESSAGE) {
      this.zoomWheel(Number(event.data.delta) || 0);
      return;
    }
    if (event.data?.type === SCROLL_MESSAGE) {
      const at = Number(event.data.at);
      if (!ArtifactView.syncScroll || !Number.isFinite(at)) return;
      for (const f of this.frames) if (f.contentWindow !== event.source) f.contentWindow?.postMessage({ type: SCROLL_MESSAGE, at }, "*");
      return;
    }
    const state = this.pageState;
    if (!state || event.data?.type !== STATE_MESSAGE) return;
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

  /** One zoom step: scales the frames in place, without reloading them. */
  private stepZoom(delta: number) {
    const next = Math.min(2, Math.max(0.5, Math.round((ArtifactView.zoom + delta) * 10) / 10));
    if (next === ArtifactView.zoom) return;
    ArtifactView.zoom = next;
    this.applyZoom();
  }

  /** Ctrl+wheel, browser-style: up (negative delta) zooms in; a notch (about 100) is one step. */
  private zoomWheel(delta: number) {
    this.zoomDelta -= delta;
    const steps = Math.trunc(this.zoomDelta / 50);
    if (!steps) return;
    this.zoomDelta -= steps * 50;
    this.stepZoom(steps * 0.1);
  }

  /** Scales the frames where they are and redraws the zoom control. */
  private applyZoom() {
    for (const f of this.frames) f.style.zoom = String(ArtifactView.zoom);
    this.updateZoom();
  }

  private updateZoom() {
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(ArtifactView.zoom * 100)}%`;
    if (this.zoomMinus) this.zoomMinus.disabled = ArtifactView.zoom <= 0.5;
    if (this.zoomPlus) this.zoomPlus.disabled = ArtifactView.zoom >= 2;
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

  /** Applies the chat panel's dragged size; the narrow layout reads it as a height. */
  private applyChatSize() {
    this.chat.style.setProperty("--artifacts-chat-size", `${Math.round(ArtifactView.chatSize)}px`);
  }

  /** Drags the grip to resize the chat: width side by side, height when stacked. */
  private startChatDrag(e: PointerEvent) {
    e.preventDefault();
    const grip = this.grip;
    grip.setPointerCapture(e.pointerId);
    grip.addClass("is-dragging");
    const move = (ev: PointerEvent) => {
      const rect = this.body.getBoundingClientRect();
      const stacked = getComputedStyle(this.body).flexDirection === "column";
      const size = stacked ? rect.bottom - ev.clientY : rect.right - ev.clientX;
      const max = stacked ? rect.height * 0.8 : rect.width * 0.7;
      ArtifactView.chatSize = Math.min(max, Math.max(stacked ? 120 : 220, size));
      this.applyChatSize();
    };
    const stop = () => {
      grip.removeClass("is-dragging");
      grip.removeEventListener("pointermove", move);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", stop, { once: true });
    grip.addEventListener("pointercancel", stop, { once: true });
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
    if (!versions.some((v) => v.version === this.selected)) this.selected = headOf(versions, this.meta?.head)?.version ?? 0;
    // not in the public API: the tab title and the view header
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
    this.renderToolbar();
    this.renderChat();
    void this.renderStage();
    void this.loadDraft();
  }

  /** The connection the chat sends with: the one picked here, else the default. */
  private chosenConnection(): Connection | undefined {
    return this.plugin.settings.connections.find((c) => c.id === ArtifactView.connectionId) ?? this.plugin.defaultConnection();
  }

  /** The composer's connection dropdown, rebuilt when the settings change. */
  renderPickers() {
    const el = this.pickers;
    if (!el) return;
    el.empty();
    const conn = this.chosenConnection();
    const select = el.createEl("select", { cls: "dropdown", attr: { "aria-label": "Connection" } });
    for (const c of this.plugin.settings.connections) select.createEl("option", { value: c.id, text: c.name });
    if (conn) select.value = conn.id;
    select.addEventListener("change", () => {
      ArtifactView.connectionId = select.value;
      this.plugin.refreshChats();
    });
    this.updateMessageButton();
    if (!conn?.model) return;
    const effort = el.createEl("select", { cls: "dropdown", attr: { "aria-label": `Reasoning for ${conn.model}` } });
    fillEfforts(effort, conn);
    effort.addEventListener("change", () => {
      setEffort(conn, effort.value);
      void this.plugin.saveSettings();
    });
  }

  /** Shows a version about to appear in the note; the metadata cache event reloads the view. */
  select(path: string, version: number) {
    if (path !== this.path) return;
    this.selected = version;
    this.viewingDraft = false;
  }

  private version(): ArtifactVersion | null {
    return this.meta?.versions.find((v) => v.version === this.selected) ?? null;
  }

  private renderToolbar() {
    const bar = this.toolbar;
    bar.empty();
    this.zoomMinus = this.zoomLabel = this.zoomPlus = null;
    const meta = this.meta;
    if (!meta) {
      bar.createSpan({ cls: "artifacts-muted", text: this.path ? `Loading ${this.path}…` : "No artifact" });
      return;
    }

    const icon = (name: string, tip: string, onClick: () => void, active = false) => {
      const b = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": tip } });
      setIcon(b, name);
      b.toggleClass("is-active", active);
      b.addEventListener("click", onClick);
      return b;
    };

    bar.createSpan({ cls: "artifacts-title", text: meta.name });

    const head = headOf(meta.versions, meta.head);
    const select = bar.createEl("select", { cls: "dropdown artifacts-version", attr: { "aria-label": "Version" } });
    const draft = this.draft;
    if (draft) select.createEl("option", { value: "draft", text: `Draft · from v${draft.base} · step ${draft.steps}` });
    for (const v of [...meta.versions].reverse()) {
      const mark = v.version === head?.version ? " · head" : "";
      select.createEl("option", { value: String(v.version), text: `v${v.version} · ${v.request.slice(0, 40)}${mark}` });
    }
    select.value = draft && this.viewingDraft ? "draft" : String(this.selected);
    select.addEventListener("change", () => {
      this.viewingDraft = select.value === "draft";
      if (!this.viewingDraft) this.selected = Number(select.value);
      this.renderToolbar();
      this.renderChat();
      void this.renderStage();
    });

    const current = this.version();
    const picked = this.viewingDraft ? null : current;
    const pinned = picked !== null && picked.version === meta.head;
    icon("pin", pinned ? "Unpin: open at the latest version" : "Open at this version", () => void this.setHead(meta, pinned ? null : picked!.version), pinned).disabled = picked === null;
    const drafted = picked !== null && picked.version === draft?.base;
    icon("trash-2", drafted ? "The draft is based on this version" : "Delete version", () => void this.deleteVersion(meta)).disabled = picked === null || drafted || meta.versions.length < 2;
    icon("download", "Import as a new version", () => void this.plugin.importArtifact(meta.path, picked?.version)).disabled = picked === null;

    const hasBase = (draft && this.viewingDraft) || (current ? baseOf(meta.versions, current) !== null : false);
    const modes = bar.createDiv("artifacts-segmented artifacts-view-modes");
    const modeButton = (name: string, tip: string, active: boolean, onClick: () => void) => {
      const b = modes.createEl("button", { cls: "clickable-icon", attr: { "aria-label": tip } });
      setIcon(b, name);
      b.toggleClass("is-active", active);
      b.title = tip;
      b.addEventListener("click", onClick);
      return b;
    };
    const setMode = (mode: Mode) => {
      ArtifactView.mode = mode;
      if (mode !== "page") ArtifactView.diffMode = mode;
      this.renderToolbar();
      void this.renderStage();
    };
    modeButton("file", "Page", ArtifactView.mode === "page", () => setMode("page"));
    // from the page, the diff icon returns to the diff view last used; on a diff, it flips code ↔ pages
    const diff = modeButton(
      "diff",
      ArtifactView.mode === "page"
        ? `Changes: ${ArtifactView.diffMode === "changes" ? "code diff" : "before / after"}`
        : ArtifactView.mode === "changes"
          ? "Before / after (pages)"
          : "Changes (code diff)",
      ArtifactView.mode !== "page",
      () => setMode(ArtifactView.mode === "page" ? ArtifactView.diffMode : ArtifactView.mode === "changes" ? "compare" : "changes"),
    );
    if (!hasBase) {
      diff.disabled = true;
      diff.title = "First version";
    }

    if (hasBase && ArtifactView.mode === "compare") {
      icon("arrow-up-down", "Scroll both together", () => {
        ArtifactView.syncScroll = !ArtifactView.syncScroll;
        this.renderToolbar();
      }, ArtifactView.syncScroll);
    }

    // the diff is text, so zoom only shows for the framed modes
    if (!hasBase || ArtifactView.mode !== "changes") {
      const zoom = bar.createDiv("artifacts-zoom");
      this.zoomMinus = zoom.createEl("button", { text: "−", attr: { "aria-label": "Zoom out" } });
      this.zoomMinus.addEventListener("click", () => this.stepZoom(-0.1));
      this.zoomLabel = zoom.createSpan({ text: "" });
      this.zoomPlus = zoom.createEl("button", { text: "+", attr: { "aria-label": "Zoom in" } });
      this.zoomPlus.addEventListener("click", () => this.stepZoom(0.1));
      this.updateZoom();
    }

    bar.createDiv("artifacts-spacer");
    icon("message-square", "Chat", () => {
      ArtifactView.chatOpen = !ArtifactView.chatOpen;
      this.renderToolbar();
      this.renderChat();
    }, ArtifactView.chatOpen);
    icon("pencil", "Rename", () => void this.plugin.renameArtifact(meta));
    if (Platform.isDesktopApp) {
      icon("share-2", "Shared on the network", () => {
        this.plugin.store.setShared(meta, !meta.shared).catch((error) => this.plugin.notify(`Sharing ${meta.name} failed: ${errorMessage(error)}`));
      }, meta.shared);
    }
    this.resetButton = icon("rotate-ccw", "Reset page state", () => void this.resetState(meta));
    this.updateReset();
    icon("file-text", "Note", () => {
      const note = this.app.vault.getFileByPath(meta.path);
      if (note) void this.app.workspace.getLeaf("split").openFile(note);
    });
    if (Platform.isDesktopApp && this.app.vault.adapter instanceof FileSystemAdapter && current) {
      const full = this.app.vault.adapter.getFullPath(`${meta.folder}/${current.file}`);
      icon("globe", "Open in browser", () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        void require("electron").shell.openPath(full);
      });
    }
    // the ⋮ menu of the hidden view header: own items first so it is never empty,
    // then whatever other plugins add to the leaf menu
    const more = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "More options" } });
    setIcon(more, "more-vertical");
    more.addEventListener("click", (event) => {
      const menu = new Menu();
      menu.addItem((item) => item.setTitle("Close tab").setIcon("x").onClick(() => this.leaf.detach()));
      menu.addItem((item) =>
        item.setTitle("Split right").setIcon("columns-3").onClick(async () => {
          const leaf = this.app.workspace.getLeaf("split");
          await leaf.setViewState(this.leaf.getViewState());
          await this.app.workspace.revealLeaf(leaf);
        }),
      );
      menu.addSeparator();
      this.app.workspace.trigger("leaf-menu", this.leaf, menu);
      menu.showAtMouseEvent(event);
    });
  }

  private async renderStage() {
    const token = ++this.renderToken;
    const meta = this.meta;
    const draft = this.viewingDraft ? this.draft : null;
    // for the draft, the version it started from
    const current = draft ? (meta?.versions.find((v) => v.version === draft.base) ?? null) : this.version();
    if (!meta || !current) {
      this.stage.empty();
      return;
    }
    const base = draft ? current : baseOf(meta.versions, current);
    const mode = base ? ArtifactView.mode : "page";
    try {
      const html = draft ? await this.plugin.store.draftPage(meta, draft) : await this.plugin.store.readVersion(meta, current);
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
      const [from, to] = [`v${base?.version}`, draft ? "Draft" : `v${current.version}`];
      if (mode === "page") {
        this.frames.push(frame(this.stage, html, storage));
      } else if (mode === "compare") {
        for (const [label, text] of [[from, before], [to, html]]) {
          const pane = this.stage.createDiv("artifacts-compare-pane");
          pane.createDiv({ cls: "artifacts-compare-label", text: label });
          this.frames.push(frame(pane, text, storage));
        }
      } else {
        this.renderDiff(before, html, from, to);
      }
    } catch (error) {
      if (token !== this.renderToken) return;
      this.stage.empty();
      this.stage.createDiv({ cls: "artifacts-error", text: errorMessage(error) });
    }
  }

  private renderDiff(before: string, after: string, from: string, to: string) {
    const diff = lineDiff(before, after);
    const wrap = this.stage.createDiv("artifacts-diff");
    wrap.createDiv({
      cls: "artifacts-diff-summary",
      text: `${from} → ${to} · +${diff.added} −${diff.removed} lines`,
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
    this.grip.toggle(ArtifactView.chatOpen && !!this.meta);
    if (!ArtifactView.chatOpen || !this.meta) return;
    chat.empty();
    this.header = chat.createDiv("artifacts-chat-head");
    this.messages = chat.createDiv("artifacts-messages");

    const composer = chat.createDiv("artifacts-composer");
    const input = composer.createEl("textarea", { attr: { rows: "3" } });
    this.input = input;
    input.value = this.typed;
    input.addEventListener("input", () => {
      this.typed = input.value;
      this.snippet = "";
    });
    const row = composer.createDiv("artifacts-composer-row");
    const clip = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Add a file" } });
    setIcon(clip, "paperclip");
    clip.addEventListener("click", (event) => this.addFileMenu(event));
    this.messageButton = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Insert a custom message" } });
    setIcon(this.messageButton, "sticky-note");
    this.messageButton.addEventListener("click", (event) => this.messageMenu(event));
    this.updateMessageButton();
    this.chips = row.createDiv("artifacts-chips");
    this.pickers = row.createDiv("artifacts-pickers");
    this.renderPickers();
    const send = row.createEl("button", { cls: "mod-cta", text: "Send" });
    this.sendButton = send;

    const run = async () => {
      const job = this.plugin.jobs.byTarget(this.path);
      if (job?.record.status === "running") this.plugin.jobs.stop(job.record.id);
      else await this.send(this.chosenConnection()?.id ?? "");
    };
    send.addEventListener("click", run);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void run();
      }
    });
    dropFiles(composer, SOURCE_EXTENSIONS, {
      file: (f) => void this.addFile(f.name, async () => textOf(f.name, await f.arrayBuffer())),
      reject: (name) => this.plugin.notify(`${name}: not one of ${SOURCE_EXTENSIONS.join(", ")}`),
    });
    this.renderChips();
    this.renderMessages();
  }

  private renderChips() {
    const chips = this.chips;
    if (!chips) return;
    chips.empty();
    for (const file of this.attached) {
      const remove = fileChip(chips, file).createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Remove" } });
      setIcon(remove, "x");
      remove.addEventListener("click", () => {
        this.attached = this.attached.filter((f) => f !== file);
        this.renderChips();
      });
    }
  }

  /** Greys the message button out with an explanation when there are no custom messages. */
  private updateMessageButton() {
    if (!this.messageButton) return;
    const count = this.plugin.settings.customMessages.filter((m) => m.name.trim()).length;
    this.messageButton.disabled = count === 0;
    this.messageButton.title = count === 0 ? "No custom messages yet — add some in Settings → Artifacts" : "Insert a custom message";
  }

  private messageMenu(event: MouseEvent) {
    const messages = this.plugin.settings.customMessages.filter((m) => m.name.trim());
    const menu = new Menu();
    for (const m of messages) {
      menu.addItem((item) =>
        item.setTitle(m.name).onClick(() => {
          const input = this.input;
          if (!input) return;
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? input.value.length;
          input.value = input.value.slice(0, start) + m.text + input.value.slice(end);
          input.selectionStart = input.selectionEnd = start + m.text.length;
          this.typed = input.value;
          this.snippet = m.name;
          input.focus();
        }),
      );
    }
    menu.showAtMouseEvent(event);
  }

  private addFileMenu(event: MouseEvent) {
    const menu = new Menu();
    menu.addItem((item) =>
      item.setTitle("File…").setIcon("file").onClick(async () => {
        const file = await chooseFile();
        if (file) await this.addFile(file.name, async () => textOf(file.name, await file.arrayBuffer()));
      }),
    );
    menu.addItem((item) =>
      item.setTitle("From vault…").setIcon("vault").onClick(async () => {
        const files = this.app.vault.getFiles().filter((f) => SOURCE_EXTENSIONS.includes(f.extension.toLowerCase()));
        const file = await pick<TFile>(this.app, files, (f) => f.path, "File");
        if (file) await this.addFile(file.name, () => textOfVaultFile(this.app, file));
      }),
    );
    menu.showAtMouseEvent(event);
  }

  private async addFile(name: string, read: () => Promise<string>) {
    const path = this.path;
    try {
      const text = (await read()).trim();
      if (!text) throw new Error("no text found (a scanned PDF has none)");
      if (path !== this.path) return;
      this.attached = [...this.attached, clipText(name, text, MAX_FILE_CHARS)];
      this.renderChips();
    } catch (error) {
      this.plugin.notify(`${name}: ${errorMessage(error)}`);
    }
  }

  /** Reads the draft and the logs again, and draws what changed. */
  private async loadDraft() {
    const meta = this.meta;
    if (!meta) return;
    const token = ++this.draftToken;
    let draft: Draft | null = null;
    let logs = new Map<number, Turn[]>();
    try {
      draft = await this.plugin.store.readDraft(meta);
      logs = await this.plugin.store.chatLogs(meta);
    } catch (error) {
      this.plugin.notify(`${meta.name}: ${errorMessage(error)}`);
    }
    if (token !== this.draftToken || this.meta?.path !== meta.path) return;
    const key = (d: Draft | null) => (d ? `${d.base} ${d.steps}` : "");
    const changed = key(draft) !== key(this.draft);
    // a new step is shown as it arrives
    if (this.draftSteps !== null && (draft?.steps ?? 0) > this.draftSteps) this.viewingDraft = true;
    if (!draft) this.viewingDraft = false;
    this.draftSteps = draft?.steps ?? 0;
    this.draft = draft;
    this.logs = logs;
    if (changed) {
      this.renderToolbar();
      void this.renderStage();
    }
    this.renderMessages();
  }

  private jobKey(job: Job | undefined): string {
    return job ? `${job.record.id} ${job.record.status}` : "";
  }

  private showJob() {
    const job = this.plugin.jobs.byTarget(this.path);
    if (this.jobKey(job) !== this.shownJob) {
      this.shownJob = this.jobKey(job);
      void this.loadDraft();
    } else if (job && this.live) this.showLive(job);
    if (this.summarizing() !== this.shownSummarizing) this.renderHeader(job?.record.status === "running");
  }

  /** Whether this artifact's chat is being summarized. */
  private summarizing(): boolean {
    return [...this.plugin.jobs.jobs.values()].some(({ record }) => record.kind === "summarize" && record.about === this.path && record.status === "running");
  }

  /** Redraws the arriving reply, staying at the bottom when already there. */
  private showLive(job: Job) {
    if (!this.live || job.record.status !== "running") return;
    const { scrollTop, scrollHeight, clientHeight } = this.messages;
    renderLive(this.live, job);
    if (scrollHeight - scrollTop - clientHeight < 40) this.messages.scrollTop = this.messages.scrollHeight;
  }

  private renderMessages() {
    const meta = this.meta;
    if (!meta || !ArtifactView.chatOpen || !this.messages) return;
    if (this.rendered) this.removeChild(this.rendered);
    this.rendered = this.addChild(new Component());
    this.messages.empty();
    const component = this.rendered;
    for (const v of meta.versions) {
      const item = this.messages.createDiv("artifacts-message");
      item.toggleClass("is-selected", !this.viewingDraft && v.version === this.selected);
      item.createDiv({ cls: "artifacts-message-text", text: v.request || "—" });
      const details = [`v${v.version}`];
      if (v.base !== undefined) details.push(`from v${v.base}`);
      if (v.model) details.push(v.model);
      if (v.seconds !== undefined) details.push(`${v.seconds} s`);
      item.createDiv({ cls: "artifacts-message-meta", text: details.join(" · ") });
      const log = this.logs.get(v.version);
      if (log) {
        const details = item.createEl("details");
        details.createEl("summary", { text: `Chat · ${log.length} ${log.length === 1 ? "message" : "messages"}` });
        // reading the chat doesn't select the version
        details.addEventListener("click", (event) => event.stopPropagation());
        const turns = details.createDiv("artifacts-log");
        for (const turn of log) renderTurn(turns, turn, this.app, meta.path, component);
      }
      item.addEventListener("click", () => {
        this.viewingDraft = false;
        this.selected = v.version;
        this.renderToolbar();
        this.renderChat();
        void this.renderStage();
      });
    }

    const job = this.plugin.jobs.byTarget(this.path);
    this.shownJob = this.jobKey(job);
    const running = job?.record.status === "running";
    const failed: TurnAction[] = [
      { label: "Edit", onClick: () => void this.editLast() },
      { label: "Retry", onClick: () => void this.retry() },
    ];
    const turns = this.draft?.turns ?? [];
    turns.forEach((turn, i) => {
      let actions: TurnAction[] = turn.error && i === turns.length - 1 && !running ? failed : [];
      if (turn.step && !running && !this.sending) actions = [{ label: "Back to here", icon: "undo-2", onClick: () => void this.backTo(i) }];
      renderTurn(this.messages, turn, this.app, meta.path, component, actions);
    });
    this.live = null;
    if (job && running) {
      this.live = this.messages.createDiv("artifacts-message artifacts-bubble");
      this.showLive(job);
    } else if (turns[turns.length - 1]?.role === "user" && !this.sending) {
      renderFailure(this.messages, job ? (job.record.error ?? "Interrupted") : "Not answered", failed);
    }
    this.messages.scrollTop = this.messages.scrollHeight;
    this.renderHeader(running);
    this.sendButton?.setText(running ? "Stop" : "Send");
    if (this.input) this.input.placeholder = this.draft ? "Message about the draft" : `Message about v${this.selected}`;
  }

  /** The draft's name and what can be done with it and with the kept chats. */
  private renderHeader(running: boolean) {
    const head = this.header;
    if (!head) return;
    head.empty();
    this.shownSummarizing = this.summarizing();
    const draft = this.draft;
    head.createSpan({ cls: draft ? "" : "artifacts-muted", text: draft ? `Draft from v${draft.base}` : "No draft" });
    head.createDiv("artifacts-spacer");
    const commit = head.createEl("button", { cls: "mod-cta", text: "Commit" });
    commit.disabled = !draft?.steps || running || this.sending;
    commit.addEventListener("click", () => void this.commit());
    const discard = head.createEl("button", { text: "Discard" });
    discard.disabled = !draft;
    discard.addEventListener("click", () => void this.discard());
    const summarize = head.createEl("button", { text: "Summarize" });
    summarize.disabled = !draft?.turns.length || running || this.sending || this.shownSummarizing;
    summarize.addEventListener("click", () => void this.summarizeChat());
    const clear = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Clear chat logs" } });
    setIcon(clear, "eraser");
    clear.disabled = !this.logs.size;
    clear.addEventListener("click", () => void this.clearLogs());
  }

  /** Sets the version the artifact opens at; null for always the latest. */
  private async setHead(meta: ArtifactMeta, version: number | null) {
    try {
      await this.plugin.store.setHead(meta, version);
      this.meta = { ...meta, head: version ?? undefined };
      this.renderToolbar();
    } catch (error) {
      this.plugin.notify(`Setting the head of ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  /** Trashes the selected version with its file and chat log, after a confirmation. */
  private async deleteVersion(meta: ArtifactMeta) {
    const current = this.version();
    if (!current || meta.versions.length < 2) return;
    if (!(await confirm(this.app, `Delete v${current.version} of ${meta.name}?`, "Delete"))) return;
    try {
      const updated = await this.plugin.store.deleteVersions(meta, [current.version]);
      this.meta = updated;
      if (!updated.versions.some((v) => v.version === this.selected)) this.selected = headOf(updated.versions, updated.head)?.version ?? 0;
      this.renderToolbar();
      this.renderChat();
      void this.renderStage();
      void this.loadDraft();
    } catch (error) {
      this.plugin.notify(`Deleting v${current.version} of ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  private async commit() {
    const meta = this.meta;
    const draft = this.draft;
    if (!meta || !draft) return;
    // a draft based on a head with later versions replaces them: the commit lands at head + 1
    const head = headOf(meta.versions, meta.head);
    const later = head && draft.base === head.version ? meta.versions.filter((v) => v.version > head.version) : [];
    const number = later.length ? draft.base + 1 : nextVersion(meta.versions);
    const first = draft.turns.find((t) => t.role === "user")?.text ?? "";
    const comment = await askText(this.app, `Commit as v${number}`, first.slice(0, 80), "Commit");
    if (comment === null) return;
    if (later.length) {
      const names = later.map((v) => `v${v.version}`).join(", ");
      if (!(await confirm(this.app, `Commit from v${draft.base}? ${names} will be deleted`, "Delete and commit"))) return;
    }
    try {
      const { version } = await this.plugin.store.commitDraft(meta, comment, later.map((v) => v.version));
      const job = this.plugin.jobs.byTarget(meta.path);
      if (job) await this.plugin.jobs.dismiss(job.record.id);
      this.plugin.versionAdded(meta.path, version);
      // else the metadata cache event reloads the view
      if (this.plugin.store.getArtifact(this.path)?.versions.some((v) => v.version === version)) this.refresh();
    } catch (error) {
      this.plugin.notify(`Committing ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  private async discard() {
    const meta = this.meta;
    const count = this.draft?.turns.length;
    if (!meta || count === undefined) return;
    if (!(await confirm(this.app, `Discard the draft and its ${count} ${count === 1 ? "message" : "messages"}?`, "Discard"))) return;
    try {
      const job = this.plugin.jobs.byTarget(meta.path);
      if (job) await this.plugin.jobs.cancel(job.record.id);
      await this.plugin.store.discardDraft(meta);
      await this.loadDraft();
    } catch (error) {
      this.plugin.notify(`Discarding the draft of ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  /** Starts the job that condenses the draft's conversation into one custom message. */
  private async summarizeChat() {
    const meta = this.meta;
    const draft = this.draft;
    if (!meta || !draft?.turns.length || this.summarizing()) return;
    const ready = await preflight(this.plugin, this.chosenConnection()?.id ?? "");
    if (!ready) return;
    const label = draft.steps ? `draft step ${draft.steps}` : `v${draft.base}`;
    await this.plugin.jobs.start(
      {
        kind: "summarize",
        title: `${meta.name} · summary`,
        about: meta.path,
        connectionId: ready.connection.id,
        messages: buildSummaryMessages(draft.turns, this.plugin.settings.customMessages, label),
      },
      ready,
    );
  }

  private async clearLogs() {
    const meta = this.meta;
    if (!meta || !(await confirm(this.app, "Delete the chat logs of all versions?", "Delete"))) return;
    try {
      await this.plugin.store.clearChatLogs(meta);
      await this.loadDraft();
    } catch (error) {
      this.plugin.notify(`Clearing the chat logs of ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  private async backTo(turnIndex: number) {
    const meta = this.meta;
    const later = (this.draft?.turns.length ?? 0) - 1 - turnIndex;
    if (!meta) return;
    if (later > 0 && !(await confirm(this.app, `Drop the ${later} later ${later === 1 ? "message" : "messages"}?`, "Drop"))) return;
    try {
      const draft = await this.plugin.store.readDraft(meta);
      if (!draft) return;
      const job = this.plugin.jobs.byTarget(meta.path);
      if (job) await this.plugin.jobs.dismiss(job.record.id);
      await this.plugin.store.backTo(meta, draft, turnIndex);
      await this.loadDraft();
    } catch (error) {
      this.plugin.notify(`Going back in ${meta.name} failed: ${errorMessage(error)}`);
    }
  }

  /** Runs what a send or a retry does, one at a time, showing its errors. */
  private async whileSending(task: () => Promise<void>) {
    if (this.sending) return;
    this.sending = true;
    try {
      await task();
    } catch (error) {
      this.plugin.notify(`Sending failed: ${errorMessage(error)}`);
    } finally {
      this.sending = false;
      this.renderMessages();
    }
  }

  private async send(connectionId: string) {
    const meta = this.meta;
    const base = this.version();
    const text = this.typed.trim();
    const files = this.attached;
    const snippet = this.snippet;
    if (!meta || !base || this.sending || (!text && !files.length)) return;
    this.typed = "";
    this.attached = [];
    this.snippet = "";
    if (this.input) this.input.value = "";
    this.renderChips();
    await this.whileSending(async () => {
      try {
        const draft = (await this.plugin.store.readDraft(meta)) ?? { base: base.version, turns: [], steps: 0 };
        draft.turns.push({ role: "user", text, ...(files.length ? { files } : {}), ...(snippet ? { snippet } : {}), created: new Date().toISOString() });
        await this.plugin.store.writeDraft(meta, draft);
      } catch (error) {
        // nothing was kept: the message goes back to the box
        if (this.path === meta.path) {
          this.typed = text;
          this.attached = files;
          this.snippet = snippet;
          this.renderChat();
        }
        throw error;
      }
      const old = this.plugin.jobs.byTarget(meta.path);
      if (old) await this.plugin.jobs.dismiss(old.record.id);
      await this.loadDraft();
      await this.request(meta, connectionId);
    });
  }

  /** Starts the job answering the draft's last message. */
  private async request(meta: ArtifactMeta, connectionId: string) {
    // the file keeps track of its path if the artifact is renamed meanwhile
    const note = this.app.vault.getFileByPath(meta.path);
    const ready = await preflight(this.plugin, connectionId);
    const current = ready && note && this.plugin.store.getArtifact(note.path);
    if (!ready || !current) return;
    const draft = await this.plugin.store.readDraft(current);
    if (draft?.turns[draft.turns.length - 1]?.role !== "user") return;
    await this.plugin.jobs.start(
      {
        kind: "chat",
        title: current.name,
        target: current.path,
        connectionId: ready.connection.id,
        messages: await chatMessages(this.plugin, current, draft),
      },
      ready,
    );
  }

  private async retry() {
    const meta = this.meta;
    if (!meta) return;
    const job = this.plugin.jobs.byTarget(meta.path);
    if (job) {
      await this.plugin.jobs.retry(job.record.id);
      return;
    }
    await this.whileSending(async () => {
      const draft = await this.plugin.store.readDraft(meta);
      if (!draft) return;
      while (draft.turns[draft.turns.length - 1]?.error) draft.turns.pop();
      await this.plugin.store.writeDraft(meta, draft);
      await this.loadDraft();
      await this.request(meta, ArtifactView.connectionId);
    });
  }

  /** Takes the unanswered message back into the box. */
  private async editLast() {
    const meta = this.meta;
    if (!meta) return;
    try {
      const draft = await this.plugin.store.readDraft(meta);
      if (!draft) return;
      while (draft.turns[draft.turns.length - 1]?.error) draft.turns.pop();
      if (draft.turns[draft.turns.length - 1]?.role !== "user") return;
      const turn = draft.turns.pop()!;
      if (draft.turns.length || draft.steps) await this.plugin.store.writeDraft(meta, draft);
      else await this.plugin.store.discardDraft(meta);
      const job = this.plugin.jobs.byTarget(meta.path);
      if (job) await this.plugin.jobs.dismiss(job.record.id);
      if (this.path !== meta.path) return;
      this.typed = turn.text;
      this.attached = turn.files ?? [];
      this.snippet = turn.snippet ?? "";
      await this.loadDraft();
      this.renderChat();
    } catch (error) {
      this.plugin.notify(`Editing the message failed: ${errorMessage(error)}`);
    }
  }
}
