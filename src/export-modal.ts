// Export panel modal: UI, render orchestration, live preview, and PDF export.
//
// drawPreview() and exportPDF() intentionally live in the same file: they
// build the *same* page structure (background → header banner → header text
// → content → footer banner → footer text → frame) from the same
// LayoutCache, just into two different targets, a live shadow-DOM preview
// vs. an HTML string handed to Electron's print pipeline. Keeping them
// together means a layout change only needs to be made once, in one place.

import {
  App, Component, FileSystemAdapter, MarkdownView, Menu, Modal, Notice, TFile, parseYaml, setIcon,
} from "obsidian";
import type MarkdownPDFPlugin from "./main";
import { PAGE_SIZES, PRESETS, PDFExportSettings } from "./settings";
import {
  mmToPx, resolvePageDims, escapeHTML, escapeCSSForStyle, resolveImageUrl,
  bgImageCssProps, buildDocCSS, resolveFont, getMathJaxCSS, stripAtFontFaces,
  getMathJaxCSSInlined, waitForMathJaxStylesheetStable,
} from "./css-builder";
import {
  normalizeMarkdown, separateBlocks, stripFrontmatter, frontmatterAsCodeBlock, stripCommentLines,
  splitMarkdownSections, startColumnsAtFirstChapter, isRTLContent, renderMarkdownToEl, frontmatterSource,
} from "./markdown";
import {
  paginateEl, buildPageLayouts, extractOutlineEntries, injectPDFOutline, PageGeometry, PageLayout,
  PageKind, PaginateOptions, assembleColumnPages, buildBandedPages, paginateElBanded,
} from "./paginator";
import { compilePattern, groupFigures } from "./figures";
import { FULL_WIDTH_CLASS, applyRelativeImageWidths, isFullWidthBlock } from "./widths";
import { CoverFieldsModal } from "./cover-fields-modal";
import {
  placeTocMarker, ensureUniqueHeadingIds, headingsIn, collectTocEntries, buildTocNodes,
  insertToc, fillTocPageNumbers,
} from "./toc";
import { NUMBERING_PRESETS, effectiveNumberingPattern, numberHeadings, patternFromSettings } from "./numbering";
import {
  coverChoiceFromFrontmatter, coverVariables, fillCoverTemplate, findTemplate, parseDefaults,
} from "./cover";
import { pdfFileName, resolveSaveLocation } from "./save-path";
import { LayoutStamp, layoutIsCurrent } from "./layout-stamp";
import { SLOT_CLASS, barInnerHTML, barSlots, slotRules } from "./header-footer";

// Electron type shims
// Minimal shims, just enough for the PDF export path below.

interface ElectronBrowserWindow {
  loadURL(url: string): void;
  close(): void;
  webContents: {
    once(event: "did-fail-load", listener: (event: unknown, code: number, desc: string) => void): void;
    once(event: "did-finish-load", listener: () => void): void;
    executeJavaScript(code: string): Promise<unknown>;
    printToPDF(options: {
      pageSize: string;
      landscape: boolean;
      printBackground: boolean;
      preferCSSPageSize?: boolean;
      margins: { marginType: string };
    }): Promise<Uint8Array>;
    print(
      options: Record<string, unknown>,
      callback?: (success: boolean, failureReason: string) => void,
    ): void;
  };
}

interface ElectronRemote {
  dialog: {
    showSaveDialog(options: {
      title: string;
      defaultPath: string;
      filters: { name: string; extensions: string[] }[];
    }): Promise<{ canceled: boolean; filePath?: string }>;
  };
  BrowserWindow: new (options: {
    show: boolean;
    webPreferences: { nodeIntegration: boolean };
  }) => ElectronBrowserWindow;
}

interface ElectronFs {
  writeFile(path: string, data: Uint8Array, cb: (err: Error | null) => void): void;
}

interface ElectronBridge {
  require(module: "@electron/remote"): ElectronRemote;
  require(module: "fs"): ElectronFs;
  require(module: string): unknown;
}

interface AppWithSettings {
  setting?: {
    open?: () => void;
    openTabById?: (id: string) => void;
  };
}

// Cached layout, holds everything drawPreview and exportPDF need so that
// zoom changes can redraw without re-paginating.
interface LayoutCache {
  layouts: PageLayout[];
  pw: number;
  ph: number;
  mTop: number;
  mLeft: number;
  mRight: number;
  footerH: number;
  headerH: number;
  contentW: number;
  contentH: number;
  docCSS: string;
  fontFamily: string;
  accentColor: string;
  pageBackground: string;
  isRTL: boolean;
  /** Language for hyphenation, empty when the text is not justified. */
  lang: string;
  /** The text and render it was made from, so an export can tell it is out of date. */
  stamp: LayoutStamp;
}

// Header / footer / frame rendering helpers
// Shared by drawPreview (DOM) and exportPDF (HTML string) below.

/** Shorthand `border` value for the page frame, shared by the preview and export paths. */
function frameBorderCSS(s: PDFExportSettings): string {
  return `${s.frameThickness}px ${s.frameStyle} ${s.frameColor}`;
}

/** Builds the page-edge frame element for the live preview shadow DOM.
 *  Inset from the page boundary by frameMargin (equal on all sides) so it
 *  sits outside the margin-bound header, footer, and content, the
 *  outermost decoration on the page. Returns null when the frame is disabled. */
function buildFrameOverlayEl(s: PDFExportSettings): HTMLElement | null {
  if (!s.frameEnabled) return null;
  const inset = `${s.frameMargin}px`;
  const frame = createDiv();
  frame.setCssStyles({
    position: "absolute", top: inset, left: inset, right: inset, bottom: inset,
    pointerEvents: "none", boxSizing: "border-box",
    border: frameBorderCSS(s),
  });
  return frame;
}

/** Returns the page-edge frame markup for the export HTML. Empty string when disabled. */
function buildFrameOverlayHTML(s: PDFExportSettings): string {
  if (!s.frameEnabled) return "";
  const inset = `${s.frameMargin}px`;
  return `<div style="position:absolute;top:${inset};left:${inset};right:${inset};bottom:${inset};pointer-events:none;box-sizing:border-box;border:${frameBorderCSS(s)};"></div>`;
}

/** Appends the left, middle and right slots of a header or footer bar to its
 *  element in the preview. */
function appendHFNodes(container: HTMLElement, center: string, left: string, right: string): void {
  for (const slot of barSlots(left, center, right)) {
    container.createSpan({ cls: SLOT_CLASS[slot.place], text: slot.text });
  }
}

/** Returns the inner HTML string for a header/footer bar (used in export HTML). */
function buildHFInnerHTML(center: string, left: string, right: string): string {
  return barInnerHTML(left, center, right, escapeHTML);
}

// File resolver

// Two-level cascade: explicit file → active file (if markdown) → most recent MarkdownView leaf.
function resolveActiveMarkdownFile(app: App, initialFile?: TFile | null): TFile | null {
  if (initialFile) return initialFile;

  // getActiveFile() returns the focused file regardless of view type;
  // the extension check is enough to confirm it is a markdown file.
  const activeFile = app.workspace.getActiveFile();
  if (activeFile?.extension === "md") return activeFile;

  // Fall back to the most recently used leaf that holds a MarkdownView,
  // covering cases where focus is on a non-file pane (search, settings, etc.).
  const leaf = app.workspace.getMostRecentLeaf();
  if (leaf?.view instanceof MarkdownView) return leaf.view.file ?? null;

  return null;
}

// Modal

/** Parses the note's frontmatter; an empty object when there is none or it is invalid. */
function readFrontmatter(md: string): Record<string, unknown> {
  const src = frontmatterSource(md);
  if (!src) return {};
  try {
    const data: unknown = parseYaml(src);
    return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export class PDFExportModal extends Modal {
  plugin: MarkdownPDFPlugin;
  // These, like renderBtn/exportBtn/loadingOverlayEl below, are assigned
  // unconditionally in buildUI() (called first thing in onOpen()), never
  // read before then, so a definite-assignment assertion is accurate here.
  private editorEl!: HTMLTextAreaElement;
  private previewEl!: HTMLElement;
  private pageCountEl!: HTMLElement;
  private noteTitleEl!: HTMLElement;
  private renderBtn!: HTMLButtonElement;
  // The viewer bar over the preview, and what it reads and writes.
  private pageWraps: HTMLElement[] = [];
  private pageLabelEl!: HTMLElement;
  private zoomLabelEl!: HTMLElement;
  private exportBtn!: HTMLButtonElement;
  private exportMenuBtn!: HTMLButtonElement;
  private loadingOverlayEl!: HTMLElement;

  // Owned Component for MarkdownRenderer, loaded on open, unloaded on close.
  private renderComponent = new Component();

  private readonly initialFile: TFile | null;
  private currentFile: TFile | null = null;
  private renderToken = 0;
  private layoutCache: LayoutCache | null = null;
  // Last reported overflow state, so the warning fires on change rather than on
  // every render. See reportOverflow().
  private contentOverflowed = false;
  // Debounce handle for settings-driven re-renders; cleared on close.
  private renderDebounceTimer: number | null = null;
  // Cover choice last reported as missing, so the notice shows once, not per keystroke.
  private missingCover: string | null = null;

  constructor(app: App, plugin: MarkdownPDFPlugin, file?: TFile) {
    super(app);
    this.plugin = plugin;
    this.initialFile = file ?? null;
  }

  async onOpen() {
    this.plugin.activeModal = this;
    this.renderComponent.load();
    this.modalEl.addClass("md2pdf-modal");
    this.buildUI(this.contentEl);

    const file = resolveActiveMarkdownFile(this.app, this.initialFile);

    if (file) {
      let content: string;
      try {
        content = await this.app.vault.read(file);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        new Notice(this.plugin.t.noteFailed(file.basename, msg));
        return;
      }

      // Guard: user may have closed the modal while vault.read was in flight.
      if (!this.plugin.activeModal) return;

      this.currentFile = file;
      this.editorEl.value = content;
      this.noteTitleEl.textContent = file.basename;
      this.noteTitleEl.title = file.path;
      this.render(true);
    }
  }

  onClose() {
    if (this.renderDebounceTimer !== null) {
      window.clearTimeout(this.renderDebounceTimer);
      this.renderDebounceTimer = null;
    }
    this.renderComponent.unload();
    this.plugin.activeModal = null;
    this.currentFile        = null;
    this.layoutCache        = null;
  }

  // UI

  private buildUI(container: HTMLElement) {
    const s = this.plugin.settings;
    const t = this.plugin.t;
    this.buildTopbar(container.createDiv({ cls: "md2pdf-topbar" }));

    const main = container.createDiv({ cls: "md2pdf-main" });

    const editorPanel = main.createDiv({ cls: "md2pdf-editor-panel" });

    // Insert buttons belong to the text, not to the page settings above.
    const tools = editorPanel.createDiv({ cls: "md2pdf-editor-tools" });
    tools.createSpan({ cls: "md2pdf-ctrl-label", text: t.insert });
    const insert = (text: string, title: string, snippet: string) => {
      const btn = tools.createEl("button", { cls: "md2pdf-btn md2pdf-btn-quiet", text });
      btn.title = title;
      btn.addEventListener("click", () => this.insertAtCursor(snippet));
    };
    insert(t.insertPageBreak, t.insertPageBreakTitle, "\n///\n");
    insert(t.insertContents, t.insertContentsTitle, "\n[TOC]\n");
    insert(t.insertOneColumn, t.insertOneColumnTitle, "\n/// 1col\n");
    insert(t.insertTwoColumns, t.insertTwoColumnsTitle, "\n/// 2col\n");

    this.editorEl = editorPanel.createEl("textarea", { cls: "md2pdf-editor" });
    this.editorEl.placeholder = t.editorHint;

    // Preview container keeps the loading overlay fixed (non-scrolling) over the panel.
    const previewContainer = main.createDiv({ cls: "md2pdf-preview-container" });
    this.buildViewerBar(previewContainer.createDiv({ cls: "md2pdf-viewbar" }));
    this.previewEl = previewContainer.createDiv({ cls: "md2pdf-preview" });
    this.previewEl.addEventListener("scroll", () => this.readCurrentPage());

    this.loadingOverlayEl = previewContainer.createDiv({ cls: "md2pdf-loading-overlay" });
    this.loadingOverlayEl.createDiv({ cls: "md2pdf-spinner" });
    this.loadingOverlayEl.createSpan({ cls: "md2pdf-loading-text", text: t.rendering });

    this.buildSidebar(main.createDiv({ cls: "md2pdf-sidebar" }), s);

    this.editorEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.render(true);
      }
    });
  }

  /** The top bar: what the panel is working on, and what it does with it. How
   *  the page is set lives in the sidebar, where a control has room for a name. */
  private buildTopbar(topbar: HTMLElement) {
    const t = this.plugin.t;
    this.noteTitleEl = topbar.createDiv({ cls: "md2pdf-topbar-title", text: t.noNote });
    const right = topbar.createDiv({ cls: "md2pdf-topbar-right" });

    this.pageCountEl = right.createSpan({ cls: "md2pdf-page-count", text: t.pages(0) });

    const settingsBtn = right.createEl("button", { cls: "md2pdf-btn md2pdf-btn-icon" });
    settingsBtn.setAttr("aria-label", t.settings);
    settingsBtn.title = t.settings;
    setIcon(settingsBtn, "settings");
    settingsBtn.addEventListener("click", () => {
      const settings = (this.app as App & AppWithSettings).setting;
      settings?.open?.();
      settings?.openTabById?.("md-pdf");
    });

    this.renderBtn = right.createEl("button", { cls: "md2pdf-btn md2pdf-btn-icon" });
    this.renderBtn.setAttr("aria-label", t.render);
    this.renderBtn.title = t.renderTitle;
    setIcon(this.renderBtn, "refresh-cw");
    this.renderBtn.addEventListener("click", () => this.render(true));

    const splitBtn = right.createDiv({ cls: "md2pdf-split-btn" });
    this.exportBtn = splitBtn.createEl("button", {
      cls: "md2pdf-btn md2pdf-btn-primary md2pdf-split-btn-main", text: t.exportPdf,
    });
    this.exportBtn.addEventListener("click", () => void this.exportPDF());

    this.exportMenuBtn = splitBtn.createEl("button", {
      cls: "md2pdf-btn md2pdf-btn-primary md2pdf-split-btn-arrow",
      attr: { "aria-label": t.moreExportOptions },
    });
    setIcon(this.exportMenuBtn, "chevron-down");
    this.exportMenuBtn.addEventListener("click", () => {
      const menu = new Menu();
      menu.addItem((item) => item.setTitle(t.exportPdf).onClick(() => void this.exportPDF()));
      menu.addItem((item) => item.setTitle(t.print).onClick(() => void this.printPDF()));
      const rect = this.exportMenuBtn.getBoundingClientRect();
      menu.showAtPosition({ x: rect.right, y: rect.bottom + 4, left: true });
    });
  }

  /**
   * The settings a note is set with, grouped down the side of the preview.
   * Everything here is the page rather than the text, and each control carries
   * its name above it, which a row across the top had no room for.
   */
  private buildSidebar(side: HTMLElement, s: PDFExportSettings) {
    const t = this.plugin.t;
    const group = (name: string): HTMLElement => {
      const box = side.createDiv({ cls: "md2pdf-side-group" });
      box.createDiv({ cls: "md2pdf-side-heading", text: name });
      return box;
    };
    const field = (parent: HTMLElement, label: string): HTMLElement => {
      const wrap = parent.createDiv({ cls: "md2pdf-field" });
      if (label) wrap.createSpan({ cls: "md2pdf-field-label", text: label });
      return wrap;
    };
    const select = (
      parent: HTMLElement, label: string, opts: Record<string, string>, val: string,
      cb: (v: string) => Promise<void>,
    ): HTMLSelectElement => {
      const el = field(parent, label).createEl("select", { cls: "md2pdf-select" });
      for (const [v, t] of Object.entries(opts)) {
        const o = el.createEl("option", { text: t, value: v });
        if (v === val) o.selected = true;
      }
      el.addEventListener("change", () => void cb(el.value));
      return el;
    };

    // Document
    const doc = group(t.groupDocument);

    const presetOpts: Record<string, string> = {};
    Object.entries(PRESETS).forEach(([k, v]) => (presetOpts[k] = v.name));
    select(doc, t.style, presetOpts, s.preset, async (v) => {
      this.plugin.applyPreset(v);
      await this.plugin.saveSettingsAndRender();
    });

    const coverOpts: Record<string, string> = { "": t.noCover };
    for (const ref of this.plugin.listCoverTemplates()) coverOpts[ref.id] = ref.name;
    select(doc, t.coverTemplate, coverOpts, s.coverTemplate, async (v) => {
      this.plugin.settings.coverTemplate = v;
      showCoverFields(v);
      await this.plugin.saveSettingsAndRender();
    });

    // Under the cover it belongs to, and only while there is one to fill in.
    const coverFieldsBtn = doc.createEl("button", {
      cls: "md2pdf-btn md2pdf-btn-quiet md2pdf-field-btn", text: t.coverFields,
    });
    coverFieldsBtn.addEventListener("click", () => new CoverFieldsModal(this.app, this.plugin).open());
    const showCoverFields = (id: string) => coverFieldsBtn.toggleClass("md2pdf-is-hidden", !id);
    showCoverFields(s.coverTemplate);

    // Numbering: "off" or a preset pattern. A custom pattern from the settings
    // shows up as its own entry so the select never hides the current state.
    const numOpts: Record<string, string> = { off: t.off };
    for (const p of NUMBERING_PRESETS) numOpts[p.pattern] = p.pattern;
    const currentPattern = patternFromSettings(s);
    if (!(currentPattern in numOpts)) numOpts[currentPattern] = currentPattern;
    select(doc, t.headingNumbers, numOpts, s.headingNumbering ? currentPattern : "off", async (v) => {
      const st = this.plugin.settings;
      st.headingNumbering = v !== "off";
      if (v !== "off") {
        const preset = NUMBERING_PRESETS.some((p) => p.pattern === v);
        st.headingNumberingStyle = preset ? v : "custom";
        if (!preset) st.headingNumberingCustom = v;
      }
      await this.plugin.saveSettingsAndRender();
    });

    // Page
    const page = group(t.groupPage);

    const sizeOpts: Record<string, string> = {};
    Object.keys(PAGE_SIZES).forEach((k) => (sizeOpts[k] = k));
    sizeOpts["Custom"] = t.custom;

    const sizeSelect = select(page, t.size, sizeOpts, s.pageSize, async () => {});
    // The width and height of a custom page, shown only while Custom is chosen.
    const customCtrl = page.createDiv({ cls: "md2pdf-field md2pdf-field-row" });
    customCtrl.toggleClass("md2pdf-is-hidden", s.pageSize !== "Custom");

    const makeNumInput = (label: string, val: number): HTMLInputElement => {
      const cell = customCtrl.createDiv({ cls: "md2pdf-field" });
      cell.createSpan({ cls: "md2pdf-field-label", text: label });
      const inp = cell.createEl("input", { cls: "md2pdf-custom-size-input" });
      inp.type = "number"; inp.min = "10"; inp.step = "1"; inp.value = String(val);
      return inp;
    };
    const wInp = makeNumInput(t.widthMm, s.customPageWidth);
    const hInp = makeNumInput(t.heightMm, s.customPageHeight);

    sizeSelect.addEventListener("change", () => {
      this.plugin.settings.pageSize = sizeSelect.value;
      customCtrl.toggleClass("md2pdf-is-hidden", sizeSelect.value !== "Custom");
      void this.plugin.saveSettingsAndRender();
    });

    const applyCustomDims = async () => {
      this.plugin.settings.customPageWidth  = Math.max(10, parseFloat(wInp.value)  || 210);
      this.plugin.settings.customPageHeight = Math.max(10, parseFloat(hInp.value) || 297);
      await this.plugin.saveSettingsAndRender();
    };
    wInp.addEventListener("change", () => void applyCustomDims());
    hInp.addEventListener("change", () => void applyCustomDims());

    select(page, t.orientation, { portrait: t.portrait, landscape: t.landscape }, s.orientation,
      async (v) => {
        this.plugin.settings.orientation = v as "portrait" | "landscape";
        await this.plugin.saveSettingsAndRender();
      },
    );

    select(page, t.columns, { "1": "1", "2": "2", "3": "3" }, String(s.columns), async (v) => {
      this.plugin.settings.columns = parseInt(v, 10) || 1;
      await this.plugin.saveSettingsAndRender();
    });

  }

  /**
   * The bar over the preview, the way a PDF viewer has one: which page is in
   * view and how large the pages are drawn. Both are about reading the preview
   * rather than setting the document, which is why they are not in the sidebar.
   */
  private buildViewerBar(bar: HTMLElement) {
    const t = this.plugin.t;
    const btn = (parent: HTMLElement, text: string, title: string, onClick: () => void) => {
      const b = parent.createEl("button", { cls: "md2pdf-btn md2pdf-btn-quiet", text });
      b.title = title;
      b.addEventListener("click", onClick);
      return b;
    };
    /** The same button carrying an icon, named for a reader who hears it. */
    const iconBtn = (parent: HTMLElement, icon: string, title: string, onClick: () => void) => {
      const b = parent.createEl("button", { cls: "md2pdf-btn md2pdf-btn-quiet md2pdf-btn-icon" });
      b.title = title;
      b.setAttr("aria-label", title);
      setIcon(b, icon);
      b.addEventListener("click", onClick);
      return b;
    };

    const pages = bar.createDiv({ cls: "md2pdf-viewbar-group" });
    iconBtn(pages, "chevron-left", t.pageBefore, () => this.goToPage(this.currentPage() - 1));
    this.pageLabelEl = pages.createSpan({ cls: "md2pdf-viewbar-label md2pdf-page-label-bar", text: "0 / 0" });
    iconBtn(pages, "chevron-right", t.pageAfter, () => this.goToPage(this.currentPage() + 1));

    const zoom = bar.createDiv({ cls: "md2pdf-viewbar-group" });
    iconBtn(zoom, "minus", t.smaller, () => this.setZoom(this.plugin.settings.previewScale - 0.1));
    this.zoomLabelEl = zoom.createSpan({ cls: "md2pdf-viewbar-label md2pdf-zoom-label" });
    iconBtn(zoom, "plus", t.larger, () => this.setZoom(this.plugin.settings.previewScale + 0.1));
    btn(zoom, t.fit, t.fitTitle, () => this.setZoom(this.fitScale()));
    this.showZoom();
  }

  /** The page the top of the preview is showing, counted from zero. */
  private currentPage(): number {
    const top = this.previewEl.scrollTop;
    let page = 0;
    this.pageWraps.forEach((wrap, i) => {
      if (wrap.offsetTop - 24 <= top) page = i;
    });
    return page;
  }

  private goToPage(index: number) {
    const wrap = this.pageWraps[Math.max(0, Math.min(this.pageWraps.length - 1, index))];
    wrap?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Writes the page the preview is showing into the bar. */
  private readCurrentPage() {
    // The preview draws before the panel is whole in one path: a note that is
    // loaded as the panel opens. Nothing to write into yet, so nothing to do.
    if (!this.pageLabelEl) return;
    const total = this.pageWraps.length;
    this.pageLabelEl.setText(`${total ? this.currentPage() + 1 : 0} / ${total}`);
  }

  private showZoom() {
    this.zoomLabelEl.setText(`${Math.round(this.plugin.settings.previewScale * 100)}%`);
  }

  private setZoom(scale: number) {
    const v = Math.max(0.2, Math.min(2, Math.round(scale * 100) / 100));
    if (v === this.plugin.settings.previewScale) return;
    this.plugin.settings.previewScale = v;
    this.showZoom();
    void this.plugin.saveSettings().then(() => { this.renderPreviewOnly(); });
  }

  /** The scale at which a page fills the width of the preview. */
  private fitScale(): number {
    const c = this.layoutCache;
    if (!c) return this.plugin.settings.previewScale;
    return (this.previewEl.clientWidth - 48) / c.pw;
  }

  private insertAtCursor(text: string) {
    const ta    = this.editorEl;
    const start = ta.selectionStart;
    const end   = ta.selectionEnd;
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
    ta.selectionStart = ta.selectionEnd = start + text.length;
    ta.focus();
  }

  // Render

  // immediate=true  → run on the next frame (button click, Ctrl+Enter, onOpen).
  // immediate=false → debounce 150 ms (settings panel changes).
  render(immediate = false) {
    const token = ++this.renderToken;
    if (this.renderDebounceTimer !== null) {
      window.clearTimeout(this.renderDebounceTimer);
      this.renderDebounceTimer = null;
    }
    this.showLoading();

    const safeDo = () =>
      this.doRender(token).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[md2pdf] render error:", err);
        this.hideLoading();
        new Notice(this.plugin.t.renderFailed(msg));
      });

    if (immediate) {
      // Double rAF: ensures the spinner paints before synchronous pagination blocks the thread.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => void safeDo()));
    } else {
      this.renderDebounceTimer = window.setTimeout(() => {
        this.renderDebounceTimer = null;
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => void safeDo()));
      }, 150);
    }
  }

  // Inserts `///` before H1/H2 headings, skipping headings inside fenced
  // code blocks and the very first heading in the document.
  private static insertAutoBreaks(
    md: string,
    breakH1: boolean,
    breakH2: boolean,
  ): string {
    if (!breakH1 && !breakH2) return md;

    const lines = md.split("\n");
    const out: string[] = [];
    let inFence = false;
    let fenceMarker = "";

    for (const line of lines) {
      if (!inFence) {
        const open = line.match(/^(`{3,}|~{3,})/);
        if (open) {
          inFence     = true;
          fenceMarker = open[1];
        } else if (out.length > 0) {
          if      (breakH1 && /^# /.test(line))  out.push("///");
          else if (breakH2 && /^## /.test(line)) out.push("///");
        }
      } else {
        // Close fence: same character, at least as long.
        const close = line.match(/^(`{3,}|~{3,})\s*$/);
        if (
          close &&
          close[1][0] === fenceMarker[0] &&
          close[1].length >= fenceMarker.length
        ) {
          inFence     = false;
          fenceMarker = "";
        }
      }
      out.push(line);
    }

    return out.join("\n");
  }

  private async doRender(token: number) {
    const s = this.plugin.settings;
    // Read once, since the panel stays editable while the render awaits, and
    // the layout is stamped with the text it was made from.
    const source = this.editorEl.value;
    let md = separateBlocks(normalizeMarkdown(source));
    const frontmatter = readFrontmatter(md);

    if (s.hideFrontmatter) {
      md = stripFrontmatter(md);
    } else {
      md = frontmatterAsCodeBlock(md);
    }

    // MD2PDF: swap the ```table-of-contents block or [TOC] / %% toc %% line for
    // the placeholder. Runs before the comment pass below, which would
    // otherwise drop the %% toc %% form.
    const tocPlacement = placeTocMarker(md, s.tocAuto, s.tocOwnPage);
    md = tocPlacement.md;

    // Drop comment-only lines before rendering: inside a paragraph Obsidian
    // leaves a <br> behind for each one, which removeEmptyBlocks cannot see.
    md = stripCommentLines(md);

    if (s.includeFilenameAsTitle && this.currentFile) {
      md = `# ${this.currentFile.basename}\n\n${md}`;
    }

    md = PDFExportModal.insertAutoBreaks(md, s.autoBreakH1, s.autoBreakH2);

    let sections = splitMarkdownSections(md, s.orientation);
    if (s.columns > 1 && s.columnsFromFirstChapter) sections = startColumnsAtFirstChapter(sections);
    const baseDims = resolvePageDims(s);
    const portraitPw = Math.min(baseDims.w, baseDims.h);
    const portraitPh = Math.max(baseDims.w, baseDims.h);
    const landscapePw = Math.max(baseDims.w, baseDims.h);
    const landscapePh = Math.min(baseDims.w, baseDims.h);

    const mTop    = mmToPx(s.marginTop);
    const mBottom = mmToPx(s.marginBottom);
    const mLeft   = mmToPx(s.marginLeft);
    const mRight  = mmToPx(s.marginRight);
    const footerH = s.showFooter && (s.showPageNumbers || !!s.footerText || s.showFooterBorder || !!s.footerImagePath)
      ? (s.footerHeight > 0 ? s.footerHeight : Math.max(28, s.footerFontSize + 14))
      : 0;
    const headerH = s.showHeader && (!!s.headerText || s.showHeaderBorder || !!s.headerImagePath)
      ? (s.headerHeight > 0 ? s.headerHeight : Math.max(20, s.headerFontSize + 10))
      : 0;

    const getGeom = (orientation: "portrait" | "landscape"): PageGeometry => {
      const pw = orientation === "landscape" ? landscapePw : portraitPw;
      const ph = orientation === "landscape" ? landscapePh : portraitPh;
      return {
        orientation,
        pw,
        ph,
        contentW: Math.max(1, pw - mLeft - mRight),
        contentH: Math.max(1, ph - mTop - mBottom - footerH - headerH),
      };
    };

    const pw = s.orientation === "landscape" ? landscapePw : portraitPw;
    const ph = s.orientation === "landscape" ? landscapePh : portraitPh;
    // Clamp to at least 1 px so the paginator sandbox never has zero dimensions.
    const contentW = Math.max(1, pw - mLeft - mRight);
    const contentH = Math.max(1, ph - mTop - mBottom - footerH - headerH);
    const isRTL    = isRTLContent(source);
    const docCSS   = buildDocCSS(s, isRTL);
    const sourcePath = this.currentFile?.path ?? "pdf-export";

    const [coverEl, ...sectionEls] = await Promise.all([
      this.renderCover(frontmatter, sourcePath),
      ...sections.map((sec) => renderMarkdownToEl(this.app, sec.content, sourcePath, this.renderComponent)),
    ]) as [HTMLElement | null, ...HTMLElement[]];

    if (token !== this.renderToken) return;

    // MD2PDF: headings, table of contents, figure blocks
    // The on-screen numbers (live-numbering.ts) also tag headings rendered
    // here; the PDF sets its own, so the tag goes.
    for (const el of sectionEls) {
      el.querySelectorAll("[data-md2pdf-num]").forEach((h) => h.removeAttribute("data-md2pdf-num"));
    }
    ensureUniqueHeadingIds(sectionEls);
    const numberingPattern = effectiveNumberingPattern(s, frontmatter);
    if (numberingPattern) {
      numberHeadings(headingsIn(sectionEls), {
        startLevel: s.headingNumberingStartLevel,
        pattern: numberingPattern,
        stripTyped: s.stripTypedHeadingNumbers,
      });
    }
    let tocSection = -1;
    if (tocPlacement.placed) {
      const b = tocPlacement.options;
      const minLevel = b.minLevel ?? s.tocMinLevel;
      const tocOpts = {
        title: b.title ?? s.tocTitle,
        minLevel,
        maxLevel: Math.max(minLevel, b.maxLevel ?? s.tocMaxLevel),
        leaders: s.tocLeaders,
        include: b.include,
        exclude: b.exclude,
      };
      const entries = collectTocEntries(sectionEls, tocOpts);
      tocSection = insertToc(sectionEls, buildTocNodes(activeDocument, entries, tocOpts));
    }
    if (s.keepFiguresTogether) {
      const figOpts = {
        captionPattern: compilePattern(s.figureCaptionPattern),
        notePattern: compilePattern(s.figureNotePattern),
      };
      for (const el of sectionEls) groupFigures(el, figOpts);
    }

    // Re-confirm the MathJax stylesheet is settled immediately before reading it.
    await waitForMathJaxStylesheetStable();
    if (token !== this.renderToken) return;

    // Strip @font-face before adding MathJax CSS to adoptedStyleSheets, document.head
    // fonts are accessible to shadow DOM per spec, and some Electron builds silently
    // fail to load fonts declared inside an adopted CSSStyleSheet.
    const rawMathCSS    = getMathJaxCSS();
    const shadowMathCSS = rawMathCSS ? stripAtFontFaces(rawMathCSS) : "";
    const fullCSS = shadowMathCSS ? `${shadowMathCSS}\n${docCSS}` : docCSS;

    const allPages: HTMLElement[][] = [];
    const pageGeometries: PageGeometry[] = [];
    const pageKinds: PageKind[] = [];
    let overflowed = false;

    // MD2PDF: the cover takes the whole area inside the margins (no header or
    // footer band) and is laid out as one flex column, never split.
    if (coverEl) {
      const g = getGeom(sections[0]?.orientation ?? s.orientation);
      const coverH = Math.max(1, g.ph - mTop - mBottom);
      const page = createDiv({ cls: "md2pdf-cover-page" });
      page.setCssStyles({ height: `${coverH - 2}px` });
      for (const child of Array.from(coverEl.children)) page.appendChild(child);
      allPages.push([page]);
      pageGeometries.push({ ...g, contentH: coverH, contentTop: mTop });
      pageKinds.push("cover");
    }

    const docLang = s.justifyText ? s.hyphenationLanguage.trim() : "";
    const pageOpts: PaginateOptions = {
      keepWithNext: s.keepHeadingsWithNext,
      minFollowPx: Math.round(s.fontSize * s.lineHeight * 2),
      ...(docLang ? { lang: docLang } : {}),
    };
    const gapPx = mmToPx(s.columnGap);
    for (let i = 0; i < sections.length; i++) {
      const geom = getGeom(sections[i].orientation);
      const isTocPage = i === tocSection && tocPlacement.ownSection;
      const cols = i === tocSection ? 1 : Math.max(1, Math.min(4, Math.round(sections[i].columns ?? s.columns)));
      const colW = cols > 1 ? Math.max(1, (geom.contentW - gapPx * (cols - 1)) / cols) : geom.contentW;
      applyRelativeImageWidths(sectionEls[i], cols);
      // A full-width figure interrupts the columns instead of taking a page of
      // its own: the text runs above and below it on the same page.
      const banded = cols > 1 && !!sectionEls[i].querySelector(`img.${FULL_WIDTH_CLASS}`);
      let pages: HTMLElement[][];
      if (banded) {
        // A little over a line of room between a band and the text beside it.
        const bandGapPx = Math.round(s.fontSize * s.lineHeight * 0.9);
        const laid = paginateElBanded(sectionEls[i], colW, geom.contentW, geom.contentH, fullCSS, {
          ...pageOpts, columns: cols, isBand: isFullWidthBlock, bandGapPx,
        });
        pages = buildBandedPages(laid.pages, cols, gapPx, s.columnRule, bandGapPx);
        if (laid.overflowed) overflowed = true;
      } else {
        const section = paginateEl(sectionEls[i], colW, geom.contentH, fullCSS, pageOpts);
        pages = cols > 1
          ? assembleColumnPages(section.pages, cols, gapPx, geom.contentH, s.columnRule)
          : section.pages;
        if (section.overflowed) overflowed = true;
      }
      for (const page of pages) {
        allPages.push(page);
        pageGeometries.push(geom);
        pageKinds.push(isTocPage ? "toc" : "content");
      }
    }

    const layouts = buildPageLayouts(allPages, s, this.currentFile?.basename ?? "", pageGeometries, pageKinds);
    if (tocPlacement.placed) fillTocPageNumbers(layouts);
    this.layoutCache = { layouts, pw, ph, mTop, mLeft, mRight, footerH, headerH, contentW, contentH, docCSS: fullCSS, fontFamily: resolveFont(s), accentColor: s.accentColor, pageBackground: s.pageBackground, isRTL, lang: docLang, stamp: { source, token } };

    this.drawPreview(this.layoutCache, s.previewScale);
    this.readCurrentPage();
    this.reportOverflow(overflowed, layouts.length);
    this.hideLoading();
  }

  /** Renders the cover page for this note, or null when it has none. The
   *  template comes from frontmatter (`deckblatt:` / `cover:`), else from the
   *  default in the settings. */
  private async renderCover(frontmatter: Record<string, unknown>, sourcePath: string): Promise<HTMLElement | null> {
    const s = this.plugin.settings;
    const choice = coverChoiceFromFrontmatter(frontmatter) ?? s.coverTemplate;
    if (!choice) return null;
    const ref = findTemplate(choice, this.plugin.listCoverTemplates());
    if (!ref) {
      if (this.missingCover !== choice) new Notice(this.plugin.t.coverMissing(choice));
      this.missingCover = choice;
      return null;
    }
    this.missingCover = null;
    const template = await this.plugin.readCoverTemplate(ref);
    const now = new Date();
    const vars = coverVariables(frontmatter, this.currentFile?.basename ?? "Export", parseDefaults(s.coverDefaults), now);
    const md = fillCoverTemplate(stripFrontmatter(normalizeMarkdown(template)), vars,
      (p) => this.resolveVaultImage(p, sourcePath), now, this.plugin.t.months);
    return renderMarkdownToEl(this.app, md, sourcePath, this.renderComponent);
  }

  /** Resolves a vault path or link text to a resource URL, or null when no such file exists. */
  private resolveVaultImage(path: string, sourcePath: string): string | null {
    if (/^(https?:|data:)/i.test(path)) return path;
    const file = this.app.vault.getAbstractFileByPath(path) ?? this.app.metadataCache.getFirstLinkpathDest(path, sourcePath);
    return file instanceof TFile ? this.app.vault.getResourcePath(file) : null;
  }

  /** Reports content the paginator could not fit or split.
   *
   * The export page is a fixed-height box with `overflow: hidden`, which CSS
   * fragmentation treats as monolithic, no break points inside, so anything
   * past its height is clipped and lost rather than moved to the next page. The
   * print pipeline cannot tell us this: `printToPDF` resolves with bytes and no
   * clipping report. So this is the only chance to warn, and it is worth taking
   * because a silently lossy PDF looks like a correct one.
   *
   * Announced only when the state changes: rendering reruns on every edit, and a
   * notice per keystroke would be worse than the silence. */
  private reportOverflow(overflowed: boolean, pageCount: number): void {
    const t = this.plugin.t;
    const pages = t.pages(pageCount);
    this.pageCountEl.textContent = overflowed ? `${pages}, ${t.contentCutOff}` : pages;

    if (overflowed && !this.contentOverflowed) new Notice(t.contentTooTall);
    this.contentOverflowed = overflowed;
  }

  private renderPreviewOnly() {
    if (!this.layoutCache) return;
    this.drawPreview(this.layoutCache, this.plugin.settings.previewScale);
    this.readCurrentPage();
  }

  // The button carries an icon and no words, so it is dimmed while the pages
  // are laid out rather than relabelled. What is going on is on the overlay.
  private showLoading() {
    this.loadingOverlayEl.addClass("md2pdf-is-active");
    this.renderBtn.disabled = true;
  }

  private hideLoading() {
    this.loadingOverlayEl.removeClass("md2pdf-is-active");
    this.renderBtn.disabled = false;
  }

  private drawPreview(c: LayoutCache, scale: number) {
    const t = this.plugin.t;
    const { layouts, pw, ph, mTop, mLeft, mRight, footerH, headerH, contentW, contentH, docCSS, fontFamily, accentColor, pageBackground, isRTL, lang } = c;
    const s = this.plugin.settings;
    this.previewEl.empty();

    // Map heading IDs → page-wrap index for in-preview anchor scrolling.
    const idToWrapIndex = new Map<string, number>();
    layouts.forEach((layout, i) => {
      for (const node of layout.pageNodes) {
        node.querySelectorAll("[id]").forEach((el) => {
          if (!idToWrapIndex.has(el.id)) idToWrapIndex.set(el.id, i);
        });
        if (node.id && !idToWrapIndex.has(node.id)) idToWrapIndex.set(node.id, i);
      }
    });

    const pageWraps: HTMLElement[] = [];
    this.pageWraps = pageWraps;

    // All pages share identical CSS, build once and adopt by reference in each shadow root.
    const shadowCSS = `
      :host {
        display: block;
        width: 100%;
        height: 100%;
        background: ${pageBackground};
        box-shadow: 0 2px 8px rgba(0,0,0,.30), 0 8px 32px rgba(0,0,0,.25);
        overflow: hidden;
        position: relative;
        box-sizing: border-box;
      }
      *, *::before, *::after { box-sizing: border-box; }
      ${slotRules()}
      ${docCSS}
    `;
    const pageSheet = new (activeWindow as unknown as typeof window).CSSStyleSheet();
    pageSheet.replaceSync(shadowCSS);

    for (const layout of layouts) {
      const pagePw = layout.pw ?? pw;
      const pagePh = layout.ph ?? ph;
      const pageContentW = layout.contentW ?? contentW;
      const pageContentH = layout.contentH ?? contentH;

      const scaledW = Math.round(pagePw * scale);
      const scaledH = Math.round(pagePh * scale);

      const wrap = this.previewEl.createDiv({ cls: "md2pdf-page-wrap" });
      wrap.setCssStyles({ width: `${scaledW}px`, height: `${scaledH}px` });
      const kindLabel = layout.kind === "cover" ? ` (${t.cover})` : layout.kind === "toc" ? ` (${t.contents})` : "";
      wrap.createDiv({ cls: "md2pdf-page-label", text: `${t.page} ${layout.pageNum}/${layout.totalPages}${kindLabel}` });
      pageWraps.push(wrap);

      const scaleWrap = wrap.createDiv({ cls: "md2pdf-page-scale" });
      scaleWrap.setCssStyles({ width: `${scaledW}px`, height: `${scaledH}px` });

      // Shadow root isolates page content from Obsidian's theme CSS.
      const shadowHost = createDiv();
      shadowHost.addClass("md2pdf-shadow-host");
      shadowHost.setCssStyles({ width: `${pagePw}px`, height: `${pagePh}px`, transform: `scale(${scale})` });
      scaleWrap.appendChild(shadowHost);

      const shadow = shadowHost.attachShadow({ mode: "open" });
      shadow.adoptedStyleSheets = [pageSheet];

      // Page background image (appended first, behind everything)
      if (s.backgroundImageEnabled && s.backgroundImagePath) {
        const bgUrl = resolveImageUrl(this.app, s.backgroundImagePath);
        if (bgUrl) {
          const isContentOnly = s.backgroundImageScope === "content-only";
          const bgEl = createDiv();
          const bgCss = bgImageCssProps(s.backgroundImageSize);
          bgEl.setCssStyles({
            position: "absolute",
            ...(isContentOnly
              ? { top: `${mTop + headerH}px`, left: `${mLeft}px`, width: `${pageContentW}px`, height: `${pageContentH}px` }
              : { inset: "0" }),
            backgroundImage:    `url('${bgUrl}')`,
            backgroundRepeat:   bgCss.repeat,
            backgroundSize:     bgCss.size,
            backgroundPosition: "center",
            opacity:            String(s.backgroundImageOpacity),
            pointerEvents:      "none",
          });
          shadow.appendChild(bgEl);
        }
      }

      const pageShowsHeader = layout.pageShowsHeader;
      const pageShowsFooter = layout.pageShowsFooter;

      // Header banner image (behind header text)
      if (pageShowsHeader && s.showHeader && s.headerImagePath) {
        const imgUrl = resolveImageUrl(this.app, s.headerImagePath);
        if (imgUrl) {
          const bannerEl = createDiv();
          bannerEl.setCssStyles({
            position: "absolute",
            top: `${mTop * 0.4}px`,
            left: `${s.headerImageMargin}px`,
            right: `${s.headerImageMargin}px`,
            height: `${headerH}px`,
            backgroundImage: `url('${imgUrl}')`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
            pointerEvents: "none",
          });
          shadow.appendChild(bannerEl);
        }
      }

      // Header text
      const hasHeader = layout.hasHeader;
      if (hasHeader) {
        const hdr = createDiv();
        hdr.setCssStyles({
          position: "absolute", top: `${mTop * 0.4}px`, left: `${mLeft}px`, right: `${mRight}px`,
          height: `${headerH}px`,
          display: "flex", alignItems: "center",
          fontSize: `${s.headerFontSize}px`, color: s.headerFontColor, fontFamily: fontFamily, whiteSpace: "nowrap",
          ...(s.showHeaderBorder ? { borderBottom: `0.5px solid ${accentColor}33` } : {}),
        });
        appendHFNodes(hdr, layout.headerCenter, layout.headerLeft, layout.headerRight);
        shadow.appendChild(hdr);
      }

      // Content
      const contentDiv = createDiv();
      contentDiv.className = "md2pdf-doc";
      if (isRTL) contentDiv.setAttribute("dir", "rtl");
      if (lang) contentDiv.setAttribute("lang", lang);
      // No explicit height or overflow:hidden, :host clips at the page edge.
      // Adding a second clip here caused bottom lines to be cut off in preview
      // due to sub-pixel rounding differences between the paginator sandbox
      // (light DOM) and the shadow DOM rendering context.
      contentDiv.setCssStyles({
        position: "absolute", top: `${layout.contentTop ?? mTop + headerH}px`, left: `${mLeft}px`,
        width: `${pageContentW}px`,
      });
      for (const node of layout.pageNodes) contentDiv.appendChild(node.cloneNode(true));
      shadow.appendChild(contentDiv);

      // Wire internal anchor links via light-DOM page-wrap scrollIntoView.
      contentDiv.querySelectorAll<HTMLAnchorElement>("a[href^='#']").forEach((a) => {
        const targetId = decodeURIComponent((a.getAttribute("href") ?? "").slice(1));
        const wrapIdx  = idToWrapIndex.get(targetId);
        if (wrapIdx !== undefined) {
          a.title = t.goToPage(wrapIdx + 1);
          a.addEventListener("click", (e) => {
            e.preventDefault();
            pageWraps[wrapIdx]?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        }
      });

      // Footer banner image (behind footer text)
      if (pageShowsFooter && s.showFooter && s.footerImagePath) {
        const imgUrl = resolveImageUrl(this.app, s.footerImagePath);
        if (imgUrl) {
          const bannerEl = createDiv();
          bannerEl.setCssStyles({
            position: "absolute",
            bottom: "0",
            left: `${s.footerImageMargin}px`,
            right: `${s.footerImageMargin}px`,
            height: `${footerH}px`,
            backgroundImage: `url('${imgUrl}')`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
            pointerEvents: "none",
          });
          shadow.appendChild(bannerEl);
        }
      }

      // Footer text
      const hasFooter = layout.hasFooter;
      if (hasFooter) {
        const footer = createDiv();
        footer.setCssStyles({
          position: "absolute", bottom: "0", left: "0", right: "0",
          height: `${footerH}px`, display: "flex", alignItems: "center",
          ...(s.showFooterBorder ? { borderTop: `0.5px solid ${accentColor}33` } : {}),
          padding: `0 ${mRight}px 0 ${mLeft}px`, fontSize: `${s.footerFontSize}px`, color: s.footerFontColor, fontFamily: fontFamily,
        });
        appendHFNodes(footer, layout.footerCenter, layout.footerLeft, layout.footerRight);
        shadow.appendChild(footer);
      }

      // Frame
      // Drawn last so it overlays the page edge on top of header/footer/content.
      const frame = buildFrameOverlayEl(s);
      if (frame) shadow.appendChild(frame);
    }
  }

  // Export

  /** Disables and enables both segments of the split button together and says
   *  on the main one what is going on. Null restores its own label. */
  private setExportBusy(label: string | null): void {
    const busy = label !== null;
    this.exportBtn.disabled = busy;
    this.exportMenuBtn.disabled = busy;
    this.exportBtn.textContent = label ?? this.plugin.t.exportPdf;
  }

  /** Ensures a layout exists, then builds the full print-ready HTML document
   *  (background → header banner → header text → content → footer banner →
   *  footer text → frame, one page-break-after div per page). Shared by
   *  exportPDF() (save to a file) and printPDF() (Electron's native print
   *  dialog), they diverge only in what they do with the result. Shows its
   *  own Notice and returns null on failure; callers own the busy state
   *  around the call. */
  private async buildExportDocument(): Promise<{ fullHTML: string; layouts: PageLayout[] } | null> {
    const s = this.plugin.settings;

    // Lay the pages out again unless they hold the panel's current text and no
    // render has been asked for since. The text changes without a render, and a
    // setting change renders after a delay. The export and print buttons are
    // already disabled, so no paint yield is needed.
    if (!layoutIsCurrent(this.layoutCache?.stamp ?? null, this.editorEl.value, this.renderToken)) {
      // Cancel any pending debounced render, this export render supersedes it.
      if (this.renderDebounceTimer !== null) {
        window.clearTimeout(this.renderDebounceTimer);
        this.renderDebounceTimer = null;
      }
      const token = ++this.renderToken;
      this.showLoading();
      try {
        await this.doRender(token);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        new Notice(this.plugin.t.renderFailed(msg));
        this.hideLoading();
        return null;
      }
    }

    const cache = this.layoutCache;
    if (!cache || cache.layouts.length === 0) {
      new Notice(this.plugin.t.nothingToExport);
      return null;
    }

    const { layouts, pw, ph, mTop, mLeft, mRight, footerH, headerH, contentW, contentH, docCSS, fontFamily, accentColor: exportAccent, pageBackground, isRTL, lang } = cache;

    const baseDims = resolvePageDims(s);
    const portraitPw = Math.min(baseDims.w, baseDims.h);
    const portraitPh = Math.max(baseDims.w, baseDims.h);
    const landscapePw = Math.max(baseDims.w, baseDims.h);
    const landscapePh = Math.min(baseDims.w, baseDims.h);

    const frameHTML = buildFrameOverlayHTML(s);

    // Resolve image URLs once (app:// works in Electron's BrowserWindow)
    const resolvedHeaderBannerUrl = (s.showHeader && s.headerImagePath)
      ? resolveImageUrl(this.app, s.headerImagePath) : "";
    const resolvedFooterBannerUrl = (s.showFooter && s.footerImagePath)
      ? resolveImageUrl(this.app, s.footerImagePath) : "";
    const resolvedBgImgUrl = (s.backgroundImageEnabled && s.backgroundImagePath)
      ? resolveImageUrl(this.app, s.backgroundImagePath) : "";

    const pageHTMLParts = layouts.map((layout) => {
      const pagePw = layout.pw ?? pw;
      const pagePh = layout.ph ?? ph;
      const pageContentW = layout.contentW ?? contentW;
      const pageContentH = layout.contentH ?? contentH;
      const pageOrientation = layout.orientation ?? (s.orientation === "landscape" ? "landscape" : "portrait");

      // Page background image HTML (rendered first so it's behind everything)
      const pageBgImgHTML = resolvedBgImgUrl ? (() => {
        const bgCss = bgImageCssProps(s.backgroundImageSize);
        const pos = s.backgroundImageScope === "content-only"
          ? `top:${mTop + headerH}px;left:${mLeft}px;width:${pageContentW}px;height:${pageContentH}px;`
          : `inset:0;`;
        const common = `background-image:url('${resolvedBgImgUrl}');background-size:${bgCss.size};background-repeat:${bgCss.repeat};background-position:center;opacity:${s.backgroundImageOpacity};pointer-events:none;`;
        return `<div style="position:absolute;${pos}${common}"></div>`;
      })() : "";

      // pageNodes have already been through postProcessRenderedHTML, which
      // strips style/script tags (preserving those inside SVGs for mermaid).
      // No further sanitisation needed, serialize directly.
      const contentHTML = layout.pageNodes.map((n) => n.outerHTML).join("\n");

      const hasExportHeader = layout.hasHeader;
      const headerBorder = s.showHeaderBorder ? `border-bottom:0.5px solid ${exportAccent}33;` : "";
      const headerHTML = hasExportHeader
        ? `<div style="position:absolute;top:${mTop * 0.4}px;left:${mLeft}px;right:${mRight}px;height:${headerH}px;display:flex;align-items:center;font-size:${s.headerFontSize}px;color:${s.headerFontColor};font-family:${fontFamily};white-space:nowrap;${headerBorder}">${buildHFInnerHTML(layout.headerCenter, layout.headerLeft, layout.headerRight)}</div>`
        : "";

      const hasExportFooter = layout.hasFooter;
      const footerBorder = s.showFooterBorder ? `border-top:0.5px solid ${exportAccent}33;` : "";
      const footerHTML = hasExportFooter
        ? `<div style="position:absolute;bottom:0;left:0;right:0;height:${footerH}px;display:flex;align-items:center;${footerBorder}padding:0 ${mRight}px 0 ${mLeft}px;font-size:${s.footerFontSize}px;color:${s.footerFontColor};font-family:${fontFamily};">${buildHFInnerHTML(layout.footerCenter, layout.footerLeft, layout.footerRight)}</div>`
        : "";

      const contentDivHTML = `<div class="md2pdf-doc"${isRTL ? ' dir="rtl"' : ''}${lang ? ` lang="${lang}"` : ""} style="position:absolute;top:${layout.contentTop ?? mTop + headerH}px;left:${mLeft}px;width:${pageContentW}px;">${contentHTML}</div>`;

      // Banner divs precede their text divs so DOM order puts text on top.
      const headerBannerHTML = (layout.pageShowsHeader && resolvedHeaderBannerUrl)
        ? `<div style="position:absolute;top:${mTop * 0.4}px;left:${s.headerImageMargin}px;right:${s.headerImageMargin}px;height:${headerH}px;background-image:url('${resolvedHeaderBannerUrl}');background-size:cover;background-position:center;background-repeat:no-repeat;pointer-events:none;"></div>`
        : "";
      const footerBannerHTML = (layout.pageShowsFooter && resolvedFooterBannerUrl)
        ? `<div style="position:absolute;bottom:0;left:${s.footerImageMargin}px;right:${s.footerImageMargin}px;height:${footerH}px;background-image:url('${resolvedFooterBannerUrl}');background-size:cover;background-position:center;background-repeat:no-repeat;pointer-events:none;"></div>`
        : "";

      return `<div class="md2pdf-export-page is-${pageOrientation}" style="width:${pagePw}px;height:${pagePh}px;">${pageBgImgHTML}${headerBannerHTML}${headerHTML}${contentDivHTML}${footerBannerHTML}${footerHTML}${frameHTML}</div>`;
    });

    // Re-confirm the MathJax stylesheet is settled immediately before the
    // capture that ends up in the exported PDF.
    await waitForMathJaxStylesheetStable();

    // Inline MathJax fonts as base64 data URIs, the export BrowserWindow's blob:
    // origin cannot resolve the app:// font paths MathJax normally references.
    const inlinedMathCSS = await getMathJaxCSSInlined();

    const printCSS = `
      *, *::before, *::after { box-sizing: border-box; }
      @page { margin: 0; }
      @page md2pdf-portrait { size: ${portraitPw}px ${portraitPh}px; margin: 0; }
      @page md2pdf-landscape { size: ${landscapePw}px ${landscapePh}px; margin: 0; }
      html, body { margin: 0; padding: 0; background: ${pageBackground}; }
      .md2pdf-export-page {
        position: relative;
        overflow: hidden;
        background: ${pageBackground};
        page-break-after: always; break-after: page;
      }
      .md2pdf-export-page.is-portrait {
        page: md2pdf-portrait;
        width: ${portraitPw}px;
        height: ${portraitPh}px;
      }
      .md2pdf-export-page.is-landscape {
        page: md2pdf-landscape;
        width: ${landscapePw}px;
        height: ${landscapePh}px;
      }
      .md2pdf-export-page:last-child { page-break-after: avoid; break-after: avoid; }
      ${docCSS}
    `;

    const fullHTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${escapeHTML(this.currentFile?.basename ?? "Export")}</title>
${inlinedMathCSS ? `<style>${escapeCSSForStyle(inlinedMathCSS)}</style>` : ""}
<style>${escapeCSSForStyle(printCSS)}</style>
</head>
<body>
${pageHTMLParts.join("\n")}
</body>
</html>`;

    return { fullHTML, layouts };
  }

  /** Creates a hidden BrowserWindow, loads fullHTML into it via a blob: URL,
   *  and resolves once the page has loaded and its @font-face fonts (including
   *  inlined MathJax fonts) are ready to capture. Shared by exportPDF() and
   *  printPDF(), they diverge after this point in what they do with the
   *  window. Callers own revoking the returned url and closing the window. */
  private async loadExportWindow(
    remote: ElectronRemote, fullHTML: string,
  ): Promise<{ win: ElectronBrowserWindow; url: string }> {
    const blob = new Blob([fullHTML], { type: "text/html" });
    const url  = URL.createObjectURL(blob);
    const win  = new remote.BrowserWindow({ show: false, webPreferences: { nodeIntegration: false } });

    win.loadURL(url);

    await new Promise<void>((resolve, reject) => {
      // Both events can fire for the same load, a flag ensures only the first one acts.
      let handled = false;
      win.webContents.once("did-fail-load", (_event: unknown, _code: number, desc: string) => {
        if (handled) return;
        handled = true;
        reject(new Error(desc));
      });
      win.webContents.once("did-finish-load", () => {
        if (handled) return;
        handled = true;
        resolve();
      });
    });

    await win.webContents.executeJavaScript("document.fonts.ready.then(() => true)").catch(() => true);

    return { win, url };
  }

  /** Resolves a vault-relative folder to an absolute OS path, so the save
   *  dialog can be pointed at it. Null when the vault isn't backed by a local
   *  folder, only the desktop app's filesystem adapter exposes these. */
  private absoluteVaultPath(vaultFolder: string): string | null {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter ? adapter.getFullPath(vaultFolder) : null;
  }

  /** Electron's bridge and the remote module, or null outside the desktop app.
   *  Obsidian uses @electron/remote; the legacy `electron.remote` property is
   *  undefined in the renderer process of modern Electron versions. */
  private desktop(): { electron: ElectronBridge; remote: ElectronRemote } | null {
    try {
      const electron = window as unknown as ElectronBridge;
      if (typeof electron.require !== "function") return null;
      const remote = electron.require("@electron/remote") as ElectronRemote | null;
      return remote?.dialog && remote.BrowserWindow ? { electron, remote } : null;
    } catch {
      return null;
    }
  }

  private async exportPDF() {
    const s = this.plugin.settings;
    const t = this.plugin.t;
    const desktop = this.desktop();
    if (!desktop) { new Notice(t.desktopOnly); return; }
    const { electron, remote } = desktop;

    this.setExportBusy(t.exporting);
    try {
      const built = await this.buildExportDocument();
      if (!built) return;
      const { fullHTML, layouts } = built;

      // Pre-filled: open on the note's own folder with its name as ".pdf", so the
      // user isn't re-picking the same folder every export. Both branches derive
      // the name the same way, so toggling the setting never changes the file
      // name, only whether a folder is suggested. Falls back to a bare file
      // name (and so to whatever the OS remembers) when there's no note or the
      // vault isn't a local folder.
      const prefill = s.prefillSaveLocation
        ? resolveSaveLocation(this.currentFile, (folder) => this.absoluteVaultPath(folder))
        : null;
      const fallbackName = pdfFileName(this.currentFile?.basename) ?? "export.pdf";

      const res = await remote.dialog.showSaveDialog({
        title: t.saveDialogTitle,
        defaultPath: prefill ?? fallbackName,
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (res.canceled || !res.filePath) return;
      const filePath = res.filePath;

      new Notice(t.generating);

      let win: ElectronBrowserWindow, url: string;
      try {
        ({ win, url } = await this.loadExportWindow(remote, fullHTML));
      } catch (err: unknown) {
        new Notice(t.pageLoadFailed(errorText(err)));
        return;
      }

      let data: Uint8Array;
      try {
        // Custom sizes embed @page dimensions in the HTML; preferCSSPageSize lets
        // Electron honour that rule. Named sizes pass the size string directly.
        const isCustom = s.pageSize === "Custom";
        const hasMixedOrientations = layouts.some((l) => l.orientation && l.orientation !== s.orientation);
        data = await win.webContents.printToPDF({
          pageSize:          (isCustom || hasMixedOrientations) ? "A4" : s.pageSize,
          landscape:         !isCustom && !hasMixedOrientations && s.orientation === "landscape",
          preferCSSPageSize: isCustom || hasMixedOrientations,
          printBackground:   true,
          margins:           { marginType: "none" },
        });
      } catch (err: unknown) {
        new Notice(t.pdfFailed(errorText(err)));
        return;
      } finally {
        URL.revokeObjectURL(url);
        win.close();
      }

      // printToPDF produces a flat PDF with no outline; inject one via pdf-lib.
      if (s.includeOutline) {
        try {
          data = await injectPDFOutline(data, extractOutlineEntries(layouts));
        } catch (outlineErr) {
          console.warn("[md2pdf] outline injection failed:", outlineErr);
        }
      }

      try {
        await new Promise<void>((resolve, reject) => {
          electron.require("fs").writeFile(filePath, data, (err: Error | null) => err ? reject(err) : resolve());
        });
        new Notice(t.saved(filePath));
      } catch (err: unknown) {
        new Notice(t.saveFailed(errorText(err)));
      }
    } catch (err: unknown) {
      console.error("[md2pdf] export error:", err);
      new Notice(t.pdfFailed(errorText(err)));
    } finally {
      this.setExportBusy(null);
    }
  }

  /** Opens Electron's native print dialog (any installed printer, or the OS's
   *  own "Save as PDF" option) on the same document exportPDF() would save
   *  directly. There's no outline injection here: once the dialog is up, the
   *  result goes straight from Electron to whatever printer or destination
   *  the user picked, not back to us. */
  private async printPDF() {
    const t = this.plugin.t;
    const desktop = this.desktop();
    if (!desktop) { new Notice(t.desktopOnly); return; }

    this.setExportBusy(t.preparingToPrint);
    // The print callback ends the busy state once the dialog closes; every
    // other way out of here ends it below.
    let handedOff = false;
    try {
      const built = await this.buildExportDocument();
      if (!built) return;

      let win: ElectronBrowserWindow, url: string;
      try {
        ({ win, url } = await this.loadExportWindow(desktop.remote, built.fullHTML));
      } catch (err: unknown) {
        new Notice(t.pageLoadFailed(errorText(err)));
        return;
      }

      win.webContents.print({}, (success: boolean, failureReason: string) => {
        // Electron reports a user-cancelled print job as a failure too, only
        // surface a Notice for genuine errors.
        if (!success && failureReason !== "cancelled") new Notice(t.printFailed(failureReason));
        URL.revokeObjectURL(url);
        win.close();
        this.setExportBusy(null);
      });
      handedOff = true;
    } catch (err: unknown) {
      console.error("[md2pdf] print error:", err);
      new Notice(t.printFailed(errorText(err)));
    } finally {
      if (!handedOff) this.setExportBusy(null);
    }
  }
}

/** The message of a thrown value, whatever was thrown. */
function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
