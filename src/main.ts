// Plugin entry point.
//
// Thin bootstrap: registers the command/context-menu entry, owns the loaded
// settings object, and hands off to PDFExportModal (export-modal.ts) and
// PDFExportSettingTab (settings-tab.ts) for everything UI-related.

import { App, Menu, Modal, Notice, Plugin, Setting, TFile, TFolder, getLanguage, normalizePath } from "obsidian";
import {
  DocStyle, PDFExportSettings, PRESETS, DEFAULT_SETTINGS, extractDocStyle, PRESET_COLOR_KEYS, CALLOUT_COLOR_KEYS,
} from "./settings";
import { PDFExportModal } from "./export-modal";
import { PDFExportSettingTab } from "./settings-tab";
import { warmUpMathJax } from "./markdown";
import { pendingRelease, releaseHistory } from "./changelog";
import { ReleaseNotesModal } from "./changelog-modal";
import { BUILTIN_COVERS, CoverTemplateRef, builtinTemplateRefs, templateHelp } from "./cover";
import { removeTypedHeadingNumbers } from "./numbering";
import { Lang, Strings, resolveLang, strings } from "./i18n";
import { fromAutoHeadingNumbers, fromAutomaticToc } from "./legacy";
import { liveTocProcessor } from "./live-toc";
import { ReadingViewNumbers, editorNumbering, refreshEditors } from "./live-numbering";

/** Plugins whose job MD2PDF takes over. */
const AUTO_TOC_PLUGIN = "automatic-table-of-contents";
const AUTO_NUMBERS_PLUGIN = "auto-heading-numbers";

export default class MarkdownPDFPlugin extends Plugin {
  declare settings: PDFExportSettings;
  activeModal: PDFExportModal | null = null;
  activeNotesModal: ReleaseNotesModal | null = null;
  private readingNumbers = new ReadingViewNumbers(this);
  presetSnapshots: Record<string, DocStyle> = {};
  /** The last version whose release notes were shown. Persisted beside the
   *  settings; undefined until the plugin has shown notes for some version. */
  lastSeenVersion: string | undefined;

  /** The language the settings were last written in, to notice a change. */
  private spokenLang: Lang = "en";

  /** The language the panel and the exported document speak. */
  get lang(): Lang {
    return resolveLang(this.settings.language, getLanguage());
  }

  /** The strings of that language. */
  get t(): Strings {
    return strings(this.lang);
  }

  async onload() {
    await this.loadSettings();
    // Deferred past startup: opening a window from onload races Obsidian's own
    // layout work, which leaves the notes behind a half-built workspace.
    this.app.workspace.onLayoutReady(() => this.showPendingReleaseNotes());
    // Fire-and-forget: pay MathJax's one-time cold-start cost now, in the
    // background, so it's already done by the time the user opens the export
    // modal instead of adding several seconds to their first real render.
    void warmUpMathJax(this.app);
    this.addCommand({
      id: "open-panel",
      name: "Open Panel",
      callback: () => this.openModal(),
    });
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        menu.addItem((item) =>
          item.setTitle("MD2PDF: Open Panel").setIcon("file-output")
              .onClick(() => this.openModal(file)),
        );
      }),
    );
    this.addCommand({
      id: "copy-cover-templates",
      name: "Copy built-in cover templates into the vault",
      callback: () => void this.copyCoverTemplates(),
    });
    this.addCommand({
      id: "remove-typed-heading-numbers",
      name: "Remove typed heading numbers from current note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.removeTypedNumbers([file]);
        return true;
      },
    });
    this.addCommand({
      id: "remove-typed-heading-numbers-all",
      name: "Remove typed heading numbers from all notes",
      callback: () => void this.removeTypedNumbers(this.app.vault.getMarkdownFiles()),
    });
    this.registerLiveToc();
    // Heading numbers on screen (display only, same count as the PDF).
    this.registerMarkdownPostProcessor(this.readingNumbers.postProcessor);
    this.registerEditorExtension(editorNumbering(this));
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      this.readingNumbers.refresh(file.path);
      refreshEditors(this.app);
    }));
    this.addSettingTab(new PDFExportSettingTab(this.app, this));
  }

  // Replacing Auto Heading Numbers / Automatic Table Of Contents

  private isPluginEnabled(id: string): boolean {
    const plugins = (this.app as App & { plugins?: { enabledPlugins?: Set<string> } }).plugins;
    return plugins?.enabledPlugins?.has(id) ?? false;
  }

  /** Renders ```table-of-contents blocks inside Obsidian. Left to Automatic
   *  Table Of Contents while that plugin is on: two handlers for one code
   *  block language would make one of the plugins fail to load. */
  private registerLiveToc(): void {
    if (!this.settings.liveToc) return;
    if (this.isPluginEnabled(AUTO_TOC_PLUGIN)) {
      console.debug("[md2pdf] Automatic Table Of Contents is on; live TOC left to it.");
      return;
    }
    try {
      this.registerMarkdownCodeBlockProcessor("table-of-contents", liveTocProcessor(this, () => ({
        title: this.settings.tocTitle,
        minLevel: this.settings.tocMinLevel,
        maxLevel: this.settings.tocMaxLevel,
      })));
    } catch (e) {
      console.warn("[md2pdf] Could not register the table-of-contents block:", e);
    }
  }

  /** Strips numbers typed into headings ("## 3. Sägen" → "## Sägen"), after
   *  a confirmation that says how much will change. */
  private async removeTypedNumbers(files: TFile[]): Promise<void> {
    const start = this.settings.headingNumberingStartLevel;
    const hits: { file: TFile; count: number }[] = [];
    for (const file of files) {
      const { count } = removeTypedHeadingNumbers(await this.app.vault.cachedRead(file), start);
      if (count) hits.push({ file, count });
    }
    if (!hits.length) {
      new Notice("MD2PDF PDF: no typed heading numbers found.");
      return;
    }
    const total = hits.reduce((n, h) => n + h.count, 0);
    const where = hits.length === 1 ? `"${hits[0].file.basename}"` : `${hits.length} notes`;
    const warn = this.isPluginEnabled(AUTO_NUMBERS_PLUGIN)
      ? " Auto Heading Numbers is still on and would write them back: turn it off first."
      : "";
    new ConfirmModal(this.app,
      `Remove ${total} heading number(s) from ${where}? MD2PDF adds the numbers at export instead.${warn}`,
      async () => {
        for (const { file } of hits) {
          await this.app.vault.process(file, (md) => removeTypedHeadingNumbers(md, start).md);
        }
        new Notice(`MD2PDF PDF: removed ${total} heading number(s) from ${where}.`);
      }).open();
  }

  // Cover templates

  /** Built-in templates first, then every .md note in the template folder. */
  listCoverTemplates(): CoverTemplateRef[] {
    const refs = builtinTemplateRefs(this.lang);
    const folder = this.app.vault.getAbstractFileByPath(normalizePath(this.settings.coverTemplateFolder || "/"));
    if (folder instanceof TFolder) {
      const files = folder.children.filter((f): f is TFile => f instanceof TFile && f.extension === "md");
      files.sort((a, b) => a.basename.localeCompare(b.basename));
      for (const f of files) refs.push({ id: `vault:${f.path}`, name: f.basename });
    }
    return refs;
  }

  async readCoverTemplate(ref: CoverTemplateRef): Promise<string> {
    if (ref.id.startsWith("builtin:")) return BUILTIN_COVERS[ref.id.slice(8)]?.content(this.t) ?? "";
    const file = this.app.vault.getAbstractFileByPath(ref.id.slice(6));
    return file instanceof TFile ? this.app.vault.cachedRead(file) : "";
  }

  /** Writes the built-in templates into the template folder as editable
   *  notes. Existing notes of the same name are left alone. */
  async copyCoverTemplates(): Promise<void> {
    const folder = normalizePath(this.settings.coverTemplateFolder || this.t.coverFolder);
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    let created = 0;
    for (const tpl of Object.values(BUILTIN_COVERS)) {
      const name = tpl.name[this.lang].replace(/[\\/:*?"<>|]/g, "");
      const path = normalizePath(`${folder}/${name}.md`);
      if (this.app.vault.getAbstractFileByPath(path)) continue;
      await this.app.vault.create(path, templateHelp(this.t) + "\n" + tpl.content(this.t));
      created++;
    }
    new Notice(created
      ? `MD2PDF PDF: ${created} cover template(s) created in "${folder}".`
      : `MD2PDF PDF: templates already exist in "${folder}".`);
  }

  onunload() {
    this.activeModal?.close();
    this.activeNotesModal?.close();
  }

  openModal(file?: TFile) {
    if (this.activeModal) this.activeModal.close();
    new PDFExportModal(this.app, this, file).open();
  }

  /** Opens the full release-notes history. Backs the Settings button.
   *  Replaces any notes window already open, matching openModal() above. */
  openReleaseNotes(): void {
    this.activeNotesModal?.close();
    this.activeNotesModal = new ReleaseNotesModal(this.app, this, releaseHistory(), "What's new");
    this.activeNotesModal.open();
  }

  /** Shows the running version's release notes once, the first time this
   *  version is seen. First install and a normal update take the same path:
   *  each shows exactly the running version's entry. */
  private showPendingReleaseNotes(): void {
    const entry = pendingRelease(this.manifest.version, this.lastSeenVersion);
    if (!entry) return;
    // Stamp before opening, so a version that arrives while the window is
    // still open can't queue a second one on the next layout-ready.
    this.lastSeenVersion = this.manifest.version;
    void this.saveSettings();
    this.activeNotesModal?.close();
    this.activeNotesModal = new ReleaseNotesModal(
      this.app, this, [entry], `MD2PDF ${entry.version}`,
    );
    this.activeNotesModal.open();
  }

  /**
   * Writes the language's own wording into the settings that reach the PDF.
   * Only a setting still holding another language's default is touched, so
   * anything the user has typed stays as they typed it.
   */
  applyLanguageDefaults() {
    const s = this.settings;
    const mine = strings(this.lang);
    const others = (["en", "de"] as const).map(strings);
    const untouched = (value: string, pick: (t: Strings) => string) =>
      others.some((t) => pick(t) === value);

    if (untouched(s.tocTitle, (t) => t.contentsTitle)) s.tocTitle = mine.contentsTitle;
    if (untouched(s.figureCaptionPattern, (t) => t.captionPattern)) s.figureCaptionPattern = mine.captionPattern;
    if (untouched(s.figureNotePattern, (t) => t.notePattern)) s.figureNotePattern = mine.notePattern;
    if (untouched(s.hyphenationLanguage, (t) => t.hyphenation)) s.hyphenationLanguage = mine.hyphenation;
    // The folder names real files, so it is only renamed while nothing is in it.
    // A vault whose templates sit in the other language's folder keeps pointing
    // at them rather than losing sight of them on a change of language.
    if (untouched(s.coverTemplateFolder, (t) => t.coverFolder) && this.folderIsEmpty(s.coverTemplateFolder)) {
      s.coverTemplateFolder = mine.coverFolder;
    }
  }

  /** True when the vault has no note in that folder, the folder itself missing
   *  included. */
  private folderIsEmpty(path: string): boolean {
    const folder = this.app.vault.getAbstractFileByPath(normalizePath(path || "/"));
    if (!(folder instanceof TFolder)) return true;
    return !folder.children.some((f) => f instanceof TFile && f.extension === "md");
  }

  async loadSettings() {
    const data = (await this.loadData() ?? await this.importFromReplacedPlugins() ?? {}) as Partial<PDFExportSettings> & {
      presetSnapshots?: Record<string, DocStyle>;
      lastSeenVersion?: string;
    };
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);

    // A fresh install speaks the app's language, so the words that reach the
    // PDF, the title of the contents and the patterns that find a caption,
    // start out in it rather than in English.
    // Every load, so a value left in the other language follows the language
    // it is read in. Only a value the user has not made their own is touched.
    this.applyLanguageDefaults();
    this.spokenLang = this.lang;

    // Migration: codeTheme was added per-preset; absent value adopts the active preset's default.
    if (data.codeTheme === undefined) {
      this.settings.codeTheme = PRESETS[this.settings.preset]?.codeTheme ?? DEFAULT_SETTINGS.codeTheme;
    }

    // Migration: boldColor was added per-preset; absent value keeps current body text color.
    if (data.boldColor === undefined) {
      this.settings.boldColor = this.settings.bodyColor;
    }

    // Migration: tableBorderColor was added per-preset; absent value uses accent
    // (matching the previous hardcoded th/td border: accentColor + 33 alpha).
    if (data.tableBorderColor === undefined) {
      this.settings.tableBorderColor = this.settings.accentColor;
    }

    this.presetSnapshots = data.presetSnapshots ?? {};
    this.lastSeenVersion = data.lastSeenVersion;
    this.validateSettings();
  }

  /** First start only: adopt the settings of the plugins MD2PDF replaces
   *  (Advanced PDF Export, Auto Heading Numbers, Automatic Table Of Contents),
   *  so exports start out looking and numbering like the notes did before. */
  private async importFromReplacedPlugins(): Promise<Record<string, unknown> | null> {
    const read = async (id: string): Promise<Record<string, unknown> | null> => {
      const path = normalizePath(`${this.app.vault.configDir}/plugins/${id}/data.json`);
      try {
        if (!(await this.app.vault.adapter.exists(path))) return null;
        const data: unknown = JSON.parse(await this.app.vault.adapter.read(path));
        return data && typeof data === "object" ? data as Record<string, unknown> : null;
      } catch {
        return null;
      }
    };
    const pdf = await read("advanced-pdf-export");
    const numbers = await read(AUTO_NUMBERS_PLUGIN);
    const toc = await read(AUTO_TOC_PLUGIN);
    if (!pdf && !numbers && !toc) return null;
    const data: Record<string, unknown> = { ...(pdf ?? {}) };
    delete data.lastSeenVersion;
    if (numbers) Object.assign(data, fromAutoHeadingNumbers(numbers));
    if (toc) Object.assign(data, fromAutomaticToc(toc));
    return data;
  }

  /** Clamps critical numeric settings to safe ranges and repairs invalid
   *  enum values. Called after load so corrupt or manually-edited JSON
   *  cannot produce invisible text, zero-size pages, or bad layout. */
  private validateSettings(): void {
    const s = this.settings;

    // Unknown preset key → fall back to default.
    if (!(s.preset in PRESETS)) {
      console.warn(`[md2pdf] Unknown preset "${s.preset}", resetting to "default".`);
      s.preset = "default";
    }

    // Font sizes must be positive to produce visible text.
    s.fontSize         = Math.max(1,  s.fontSize);
    s.headerFontSize   = Math.max(1,  s.headerFontSize);
    s.footerFontSize   = Math.max(1,  s.footerFontSize);

    // Margins must be non-negative; zero is allowed (full-bleed layouts).
    s.marginTop        = Math.max(0,  s.marginTop);
    s.marginBottom     = Math.max(0,  s.marginBottom);
    s.marginLeft       = Math.max(0,  s.marginLeft);
    s.marginRight      = Math.max(0,  s.marginRight);

    // Custom page dimensions need a printable minimum.
    s.customPageWidth  = Math.max(10, s.customPageWidth);
    s.customPageHeight = Math.max(10, s.customPageHeight);

    // Preview scale must be a usable positive fraction.
    s.previewScale     = Math.max(0.1, Math.min(3, s.previewScale));

    // Page-number start must be at least 1.
    s.pageNumberStart  = Math.max(1,  s.pageNumberStart);

    // MD2PDF settings.
    s.columns    = Math.max(1, Math.min(4, Math.round(s.columns || 1)));
    s.columnGap  = Math.max(0, s.columnGap);
    s.tocMinLevel = Math.max(1, Math.min(6, Math.round(s.tocMinLevel)));
    s.tocMaxLevel = Math.max(s.tocMinLevel, Math.min(6, Math.round(s.tocMaxLevel)));
    s.headingNumberingStartLevel = Math.max(1, Math.min(6, Math.round(s.headingNumberingStartLevel)));
    if (!["dotted", "solid", "none"].includes(s.tocLeaders)) s.tocLeaders = "dotted";
    if (!s.headingNumberingStyle) s.headingNumberingStyle = DEFAULT_SETTINGS.headingNumberingStyle;

    // Page-number format: fall back to default when cleared.
    if (!s.pageNumberFormat || !s.pageNumberFormat.trim()) {
      s.pageNumberFormat = DEFAULT_SETTINGS.pageNumberFormat;
    }
  }

  async saveSettings() {
    // A change of language carries the words that reach the PDF with it, as
    // long as they are still the other language's own.
    if (this.lang !== this.spokenLang) {
      this.spokenLang = this.lang;
      this.applyLanguageDefaults();
    }
    await this.saveData({
      ...this.settings,
      presetSnapshots: this.presetSnapshots,
      lastSeenVersion: this.lastSeenVersion,
    });
    this.refreshLiveNumbers();
  }

  /** Re-labels headings in open editors and reading views. */
  refreshLiveNumbers(): void {
    this.readingNumbers.refresh();
    refreshEditors(this.app);
  }

  async saveSettingsAndRender() {
    await this.saveSettings();
    this.activeModal?.render();
  }

  applyPreset(key: string, reset = false) {
    const p = PRESETS[key];
    if (!p) return;
    if (reset) {
      delete this.presetSnapshots[key];
    } else {
      this.presetSnapshots[this.settings.preset] = extractDocStyle(this.settings);
    }
    this.settings.preset = key;
    Object.assign(this.settings, p, reset ? {} : (this.presetSnapshots[key] ?? {}));
  }

  /** Restores the Colors-group pickers of the active preset to PRESETS defaults.
   *  Other presets' snapshots and non-color settings are left untouched. */
  resetPresetColors(): void {
    const key = this.settings.preset;
    const p = PRESETS[key];
    if (!p) return;
    for (const k of PRESET_COLOR_KEYS) {
      this.settings[k] = p[k];
    }
    const snap = this.presetSnapshots[key];
    if (snap) {
      for (const k of PRESET_COLOR_KEYS) {
        snap[k] = p[k];
      }
    }
  }

  /** Restores all per-type callout color pickers to their DEFAULT_SETTINGS values. */
  resetCalloutColors(): void {
    for (const k of CALLOUT_COLOR_KEYS) {
      this.settings[k] = DEFAULT_SETTINGS[k];
    }
  }
}

/** A yes/no question before changing notes. */
class ConfirmModal extends Modal {
  constructor(app: App, private message: string, private onConfirm: () => Promise<void>) {
    super(app);
  }

  onOpen() {
    this.setTitle("MD2PDF");
    this.contentEl.createEl("p", { text: this.message });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setButtonText("Remove").setDestructive().onClick(() => {
        this.close();
        void this.onConfirm();
      }));
  }

  onClose() {
    this.contentEl.empty();
  }
}
