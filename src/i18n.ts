// Language (MD2PDF).
//
// Two languages, English and German, for everything a reader of the panel or of
// an exported PDF sees. The settings page is left in English on purpose: it is
// a list of typographic terms, and a translation of those reads worse than the
// terms themselves.
//
// `auto` follows the interface language Obsidian reports through `getLanguage()`,
// which the plugin reads and passes in. Anything it does not know falls back to
// English.
//
// Imports nothing from `obsidian`, so the tests reach all of it.

export type Lang = "en" | "de";
/** What the setting holds: a language, or the app's own. */
export type LangSetting = Lang | "auto";

export interface Strings {
  /** The panel and the bars around the preview. */
  render: string;
  renderTitle: string;
  exportPdf: string;
  exporting: string;
  preparingToPrint: string;
  print: string;
  moreExportOptions: string;
  settings: string;
  pages: (n: number) => string;
  page: string;
  cover: string;
  contents: string;
  insert: string;
  insertPageBreak: string;
  insertPageBreakTitle: string;
  insertContents: string;
  insertContentsTitle: string;
  insertOneColumn: string;
  insertOneColumnTitle: string;
  insertTwoColumns: string;
  insertTwoColumnsTitle: string;
  rendering: string;
  /** The hint the empty panel shows. */
  editorHint: string;
  pageBefore: string;
  pageAfter: string;
  smaller: string;
  larger: string;
  fit: string;
  fitTitle: string;
  /** The top bar before a note is loaded. */
  noNote: string;
  goToPage: (n: number) => string;
  /** The sidebar beside the preview. */
  groupDocument: string;
  groupPage: string;
  style: string;
  coverTemplate: string;
  noCover: string;
  headingNumbers: string;
  off: string;
  size: string;
  custom: string;
  widthMm: string;
  heightMm: string;
  orientation: string;
  portrait: string;
  landscape: string;
  columns: string;
  /** What the panel says when something happens. */
  openPanel: string;
  noteFailed: (name: string, reason: string) => string;
  renderFailed: (reason: string) => string;
  coverMissing: (name: string) => string;
  nothingToExport: string;
  contentCutOff: string;
  generating: string;
  pageLoadFailed: (reason: string) => string;
  contentTooTall: string;
  saveDialogTitle: string;
  saved: (path: string) => string;
  saveFailed: (reason: string) => string;
  pdfFailed: (reason: string) => string;
  printFailed: (reason: string) => string;
  desktopOnly: string;
  whatsNew: string;
  /** Removing heading numbers typed into notes. */
  noTypedNumbers: string;
  removeNumbersAsk: (count: number, notes: number, name: string, autoNumbersOn: boolean) => string;
  removedNumbers: (count: number, notes: number, name: string) => string;
  remove: string;
  changeFailed: (reason: string) => string;
  /** Copying the built-in cover templates into the vault. */
  templatesCreated: (count: number, folder: string) => string;
  templatesExist: (folder: string) => string;
  /** The rows of the built-in report cover, and the help in a copied template. */
  coverAuthor: string;
  coverCourse: string;
  coverClass: string;
  coverSchool: string;
  coverOrganization: string;
  coverSupervisor: string;
  coverDate: string;
  coverHelp: string;
  /** Where a vault keeps its own cover templates. */
  coverFolder: string;
  /** The window that fills in a cover's fields. */
  coverFields: string;
  coverFieldsIntro: string;
  coverFieldsOther: string;
  coverSubtitle: string;
  coverKind: string;
  coverLogo: string;
  save: string;
  cancel: string;
  /** Words that reach the PDF or a template. */
  contentsTitle: string;
  months: string[];
  captionPattern: string;
  notePattern: string;
  hyphenation: string;
}

const EN: Strings = {
  render: "Render",
  renderTitle: "Render the preview again (Ctrl+Enter)",
  exportPdf: "Export PDF",
  exporting: "Exporting…",
  preparingToPrint: "Preparing to print…",
  print: "Print…",
  moreExportOptions: "More export options",
  settings: "Settings",
  pages: (n) => `${n} ${n === 1 ? "page" : "pages"}`,
  page: "Page",
  cover: "Cover",
  contents: "Contents",
  insert: "Insert",
  insertPageBreak: "Page break",
  insertPageBreakTitle: "A page break here (///)",
  insertContents: "Contents",
  insertContentsTitle: "A table of contents with page numbers here ([TOC])",
  insertOneColumn: "1 column",
  insertOneColumnTitle: "A page break, and one column from here on (/// 1col)",
  insertTwoColumns: "2 columns",
  insertTwoColumnsTitle: "A page break, and two columns from here on (/// 2col)",
  rendering: "Rendering…",
  editorHint: `Type or paste Markdown here to preview and export it as a PDF.

Open the panel from a note's right-click menu, the command palette or a shortcut to load that note.

/// on a line of its own breaks the page, with landscape, portrait, 2col or 1col after it to change the page from there on.
A table-of-contents block or [TOC] on a line of its own becomes the contents, each entry with its page.
A width behind a picture's link is a share of the measure: ![Title|100%](picture.webp) spans the columns.
Frontmatter: numbering: 1.1. for this note's heading numbers, cover: <template> for its cover page.

Mermaid diagrams, Markdown tables and formulas are laid out as Obsidian lays them out.`,
  pageBefore: "The page before",
  pageAfter: "The page after",
  smaller: "Smaller",
  larger: "Larger",
  fit: "Fit",
  fitTitle: "A page as wide as the preview",
  noNote: "No note",
  goToPage: (n) => `Go to page ${n}`,
  groupDocument: "Document",
  groupPage: "Page",
  style: "Style",
  coverTemplate: "Cover",
  noCover: "No cover",
  headingNumbers: "Heading numbers",
  off: "Off",
  size: "Size",
  custom: "Custom",
  widthMm: "Width (mm)",
  heightMm: "Height (mm)",
  orientation: "Orientation",
  portrait: "Portrait",
  landscape: "Landscape",
  columns: "Columns",
  openPanel: "MD2PDF: Open panel",
  noteFailed: (name, reason) => `Failed to read file "${name}": ${reason}`,
  renderFailed: (reason) => `MD2PDF: render failed: ${reason}`,
  coverMissing: (name) => `MD2PDF: cover template "${name}" not found.`,
  nothingToExport: "Nothing to export.",
  contentCutOff: "content cut off",
  generating: "MD2PDF: generating PDF…",
  pageLoadFailed: (reason) => `MD2PDF: failed to load page: ${reason}`,
  contentTooTall: "MD2PDF: some content is taller than one page and cannot be split, so it "
    + "will be cut off. A smaller font, larger margins or a shorter block let it fit.",
  saveDialogTitle: "Save PDF",
  saved: (path) => `MD2PDF: PDF saved to ${path}`,
  saveFailed: (reason) => `MD2PDF: failed to save: ${reason}`,
  pdfFailed: (reason) => `MD2PDF: failed to write the PDF: ${reason}`,
  printFailed: (reason) => `MD2PDF: print failed: ${reason}`,
  desktopOnly: "MD2PDF needs the Obsidian desktop app to write a PDF.",
  whatsNew: "What's new",
  noTypedNumbers: "MD2PDF: no typed heading numbers found.",
  removeNumbersAsk: (count, notes, name, autoNumbersOn) =>
    `Remove ${count} heading ${count === 1 ? "number" : "numbers"} from `
    + `${notes === 1 ? `"${name}"` : `${notes} notes`}? MD2PDF adds the numbers at export instead.`
    + (autoNumbersOn
      ? " Auto Heading Numbers is still on and would write them back, so turn it off first."
      : ""),
  removedNumbers: (count, notes, name) =>
    `MD2PDF: removed ${count} heading ${count === 1 ? "number" : "numbers"} from `
    + `${notes === 1 ? `"${name}"` : `${notes} notes`}.`,
  remove: "Remove",
  changeFailed: (reason) => `MD2PDF: the notes could not be changed: ${reason}`,
  templatesCreated: (count, folder) =>
    `MD2PDF: ${count} cover ${count === 1 ? "template" : "templates"} created in "${folder}".`,
  templatesExist: (folder) => `MD2PDF: the templates already exist in "${folder}".`,
  coverAuthor: "Written by",
  coverCourse: "Course",
  coverClass: "Class",
  coverSchool: "School",
  coverOrganization: "Organization",
  coverSupervisor: "Supervised by",
  coverDate: "Date",
  coverHelp: `Cover template for MD2PDF.
Placeholders: {{title}} {{date}} {{date:DD.MM.YYYY}} {{today}} {{author}} or any other frontmatter key.
Conditional: {{#key}}only when set{{/key}}, {{^key}}only when empty{{/key}}.
An image from the vault: {{img:folder/logo.png}} or {{img:logo}} (a key holding a path).
Open space: {{fill}} on a line of its own.
Chosen in a note: frontmatter "cover: <name of this file>", "cover: none" turns it off.
Write HTML blocks without blank lines in them, which Markdown would break apart.`,
  coverFolder: "Templates/Covers",
  coverFields: "Cover fields",
  coverFieldsIntro: "What every cover starts from. A note that says the same in its own frontmatter wins over it.",
  coverFieldsOther: "Other fields, one \"key: value\" a line",
  coverSubtitle: "Subtitle",
  coverKind: "Kind of work",
  coverLogo: "Logo",
  save: "Save",
  cancel: "Cancel",
  contentsTitle: "Table of contents",
  months: ["January", "February", "March", "April", "May", "June",
           "July", "August", "September", "October", "November", "December"],
  captionPattern: "^(Figure|Fig\\.|Table|Tab\\.|Abbildung|Abb\\.|Bild|Tabelle)\\s*\\d+",
  notePattern: "^(Notes?|Sources?|Anmerkung(en)?|Anm\\.|Quellen?)(?![\\wäöüß])",
  hyphenation: "en",
};

const DE: Strings = {
  render: "Setzen",
  renderTitle: "Die Vorschau neu setzen (Strg+Enter)",
  exportPdf: "PDF schreiben",
  exporting: "Wird geschrieben…",
  preparingToPrint: "Druck wird vorbereitet…",
  print: "Drucken…",
  moreExportOptions: "Weitere Ausgaben",
  settings: "Einstellungen",
  pages: (n) => `${n} ${n === 1 ? "Seite" : "Seiten"}`,
  page: "Seite",
  cover: "Deckblatt",
  contents: "Inhalt",
  insert: "Einfügen",
  insertPageBreak: "Seitenumbruch",
  insertPageBreakTitle: "Hier einen Seitenumbruch (///)",
  insertContents: "Inhaltsverzeichnis",
  insertContentsTitle: "Hier ein Inhaltsverzeichnis mit Seitenzahlen ([TOC])",
  insertOneColumn: "1 Spalte",
  insertOneColumnTitle: "Seitenumbruch, und ab hier eine Spalte (/// 1col)",
  insertTwoColumns: "2 Spalten",
  insertTwoColumnsTitle: "Seitenumbruch, und ab hier zwei Spalten (/// 2col)",
  rendering: "Wird gesetzt…",
  editorHint: `Hier Markdown eingeben oder einfügen, um es zu sehen und als PDF zu schreiben.

Das Panel aus dem Rechtsklickmenü einer Notiz, über die Befehlsliste oder ein Tastenkürzel öffnen, dann ist die Notiz geladen.

/// in einer eigenen Zeile bricht die Seite um, mit landscape, portrait, 2col oder 1col dahinter ändert sich die Seite ab dort.
Ein table-of-contents-Block oder [TOC] in einer eigenen Zeile wird zum Verzeichnis, jeder Eintrag mit seiner Seite.
Eine Breite hinter dem Link eines Bildes ist ein Anteil der Satzbreite: ![Titel|100%](bild.webp) läuft über die Spalten.
Frontmatter: nummerierung: 1.1. für die Überschriften dieser Notiz, deckblatt: <Vorlage> für ihr Deckblatt.

Mermaid-Diagramme, Markdown-Tabellen und Formeln werden gesetzt, wie Obsidian sie setzt.`,
  pageBefore: "Eine Seite zurück",
  pageAfter: "Eine Seite vor",
  smaller: "Kleiner",
  larger: "Größer",
  fit: "Breite",
  fitTitle: "Eine Seite so breit wie die Vorschau",
  noNote: "Keine Notiz",
  goToPage: (n) => `Zu Seite ${n}`,
  groupDocument: "Dokument",
  groupPage: "Seite",
  style: "Stil",
  coverTemplate: "Deckblatt",
  noCover: "Keines",
  headingNumbers: "Nummerierung",
  off: "Aus",
  size: "Format",
  custom: "Eigenes",
  widthMm: "Breite (mm)",
  heightMm: "Höhe (mm)",
  orientation: "Ausrichtung",
  portrait: "Hochformat",
  landscape: "Querformat",
  columns: "Spalten",
  openPanel: "MD2PDF: Panel öffnen",
  noteFailed: (name, reason) => `Die Datei "${name}" ließ sich nicht lesen: ${reason}`,
  renderFailed: (reason) => `MD2PDF: Satz fehlgeschlagen: ${reason}`,
  coverMissing: (name) => `MD2PDF: Deckblattvorlage "${name}" nicht gefunden.`,
  nothingToExport: "Nichts zu schreiben.",
  contentCutOff: "Inhalt abgeschnitten",
  generating: "MD2PDF: PDF wird geschrieben…",
  pageLoadFailed: (reason) => `MD2PDF: Die Seite ließ sich nicht laden: ${reason}`,
  contentTooTall: "MD2PDF: Ein Teil des Inhalts ist höher als eine Seite und lässt sich nicht "
    + "teilen, er wird abgeschnitten. Eine kleinere Schrift, breitere Ränder oder ein kürzerer "
    + "Block lassen ihn passen.",
  saveDialogTitle: "PDF sichern",
  saved: (path) => `MD2PDF: PDF gesichert unter ${path}`,
  saveFailed: (reason) => `MD2PDF: Sichern fehlgeschlagen: ${reason}`,
  pdfFailed: (reason) => `MD2PDF: Das PDF ließ sich nicht schreiben: ${reason}`,
  printFailed: (reason) => `MD2PDF: Drucken fehlgeschlagen: ${reason}`,
  desktopOnly: "MD2PDF braucht die Desktop-App von Obsidian, um ein PDF zu schreiben.",
  whatsNew: "Neuigkeiten",
  noTypedNumbers: "MD2PDF: Keine eingetippten Überschriftennummern gefunden.",
  removeNumbersAsk: (count, notes, name, autoNumbersOn) =>
    `${count} ${count === 1 ? "Überschriftennummer" : "Überschriftennummern"} aus `
    + `${notes === 1 ? `"${name}"` : `${notes} Notizen`} entfernen? MD2PDF setzt die Nummern `
    + "beim Export selbst."
    + (autoNumbersOn
      ? " Auto Heading Numbers ist noch an und würde sie zurückschreiben, also zuerst abschalten."
      : ""),
  removedNumbers: (count, notes, name) =>
    `MD2PDF: ${count} ${count === 1 ? "Überschriftennummer" : "Überschriftennummern"} aus `
    + `${notes === 1 ? `"${name}"` : `${notes} Notizen`} entfernt.`,
  remove: "Entfernen",
  changeFailed: (reason) => `MD2PDF: Die Notizen ließen sich nicht ändern: ${reason}`,
  templatesCreated: (count, folder) =>
    `MD2PDF: ${count} ${count === 1 ? "Deckblattvorlage" : "Deckblattvorlagen"} in "${folder}" angelegt.`,
  templatesExist: (folder) => `MD2PDF: Die Vorlagen liegen schon in "${folder}".`,
  coverAuthor: "Verfasst von",
  coverCourse: "Fach",
  coverClass: "Klasse",
  coverSchool: "Schule",
  coverOrganization: "Betrieb",
  coverSupervisor: "Betreuung",
  coverDate: "Datum",
  coverHelp: `Deckblattvorlage für MD2PDF.
Platzhalter: {{title}} {{date}} {{date:DD.MM.YYYY}} {{heute}} {{autor}} oder jeder andere Frontmatter-Schlüssel.
Bedingt: {{#schluessel}}nur wenn gesetzt{{/schluessel}}, {{^schluessel}}nur wenn leer{{/schluessel}}.
Bild aus dem Vault: {{img:Ordner/logo.png}} oder {{img:logo}} (Schlüssel mit Pfad).
Freier Abstand: {{fill}} auf einer eigenen Zeile.
Auswahl in der Notiz: Frontmatter "deckblatt: <Name dieser Datei>", "deckblatt: keins" schaltet es ab.
HTML-Blöcke ohne Leerzeilen schreiben, sonst trennt Markdown sie auf.`,
  coverFolder: "Vorlagen/Deckblätter",
  coverFields: "Deckblattfelder",
  coverFieldsIntro: "Woraus jedes Deckblatt ausgeht. Was eine Notiz im eigenen Frontmatter sagt, geht vor.",
  coverFieldsOther: "Weitere Felder, je Zeile \"Schlüssel: Wert\"",
  coverSubtitle: "Untertitel",
  coverKind: "Art der Arbeit",
  coverLogo: "Logo",
  save: "Sichern",
  cancel: "Abbrechen",
  contentsTitle: "Inhaltsverzeichnis",
  months: ["Januar", "Februar", "März", "April", "Mai", "Juni",
           "Juli", "August", "September", "Oktober", "November", "Dezember"],
  captionPattern: "^(Abbildung|Abb\\.|Bild|Tabelle|Tab\\.|Figure|Fig\\.|Table)\\s*\\d+",
  notePattern: "^(Anmerkung(en)?|Anm\\.|Quellen?|Notes?|Sources?)(?![\\wäöüß])",
  hyphenation: "de",
};

const TABLE: Record<Lang, Strings> = { en: EN, de: DE };

/** The language a tag names, or null where it is none of them. */
export function langOf(tag: string | null | undefined): Lang | null {
  const t = (tag ?? "").trim().toLowerCase();
  if (t.startsWith("de")) return "de";
  if (t.startsWith("en")) return "en";
  return null;
}

/**
 * The language to speak. Under `auto` it is the one the app is set to, which
 * the caller reads from Obsidian, and English where that is neither of the two.
 */
export function resolveLang(setting: LangSetting, appLang?: string | null): Lang {
  if (setting !== "auto") return setting;
  return langOf(appLang) ?? "en";
}

/** The strings of a language. */
export function strings(lang: Lang): Strings {
  return TABLE[lang];
}
