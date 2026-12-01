// Heading numbers shown inside Obsidian (MD2PDF).
//
// Display only: the note text stays unnumbered. The editor (source mode and
// live preview) gets a widget in front of each heading's text, reading view a
// `data-md2pdf-num` attribute that styles.css shows with ::before. Both use the
// same count as the PDF (numbering.ts), including the per-note frontmatter
// choice, so what is on screen is what the export will print.
//
// A heading that still carries a typed number ("## 3. Sägen") is left as it
// is, so nothing shows twice while old notes are being cleaned up.

import { App, MarkdownPostProcessorContext, MarkdownView, TFile, editorInfoField } from "obsidian";
import { Extension, RangeSetBuilder, StateEffect } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import type { PDFExportSettings } from "./settings";
import { computeHeadingNumbers, effectiveNumberingPattern, hasTypedNumber, scanHeadingLines } from "./numbering";

export interface LiveNumberingHost {
  app: App;
  settings: PDFExportSettings;
}

/** The pattern to show for a file, or "" when nothing should be shown. */
export function livePattern(host: LiveNumberingHost, file: TFile | null): string {
  const s = host.settings;
  if (!s.liveNumbering || !file) return "";
  const fm = host.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
  return effectiveNumberingPattern(s, fm as Record<string, unknown>);
}

/** Heading line → label for a file, from the metadata cache. */
export function numbersFromCache(host: LiveNumberingHost, file: TFile | null): Map<number, string> {
  const out = new Map<number, string>();
  const pattern = livePattern(host, file);
  if (!pattern || !file) return out;
  const headings = host.app.metadataCache.getFileCache(file)?.headings ?? [];
  const labels = computeHeadingNumbers(headings.map((h) => h.level), host.settings.headingNumberingStartLevel, pattern);
  headings.forEach((h, i) => {
    const label = labels[i];
    if (label !== null && !hasTypedNumber(h.heading)) out.set(h.position.start.line, label);
  });
  return out;
}

// Reading view

interface Tracked {
  heading: HTMLElement;
  section: HTMLElement;
  ctx: MarkdownPostProcessorContext;
  path: string;
  born: number;
}

export class ReadingViewNumbers {
  private tracked = new Set<Tracked>();

  constructor(private host: LiveNumberingHost) {}

  readonly postProcessor = (el: HTMLElement, ctx: MarkdownPostProcessorContext): void => {
    const headings = el.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6");
    if (!headings.length || !ctx.getSectionInfo(el)) return;
    const numbers = this.numbersFor(ctx.sourcePath);
    for (const heading of Array.from(headings)) {
      if (heading.closest(".callout, blockquote")) continue;
      const t: Tracked = { heading, section: el, ctx, path: ctx.sourcePath, born: Date.now() };
      this.tracked.add(t);
      this.apply(t, numbers);
    }
  };

  /** Re-labels the headings of one file (or all) after an edit or a settings change. */
  refresh(path?: string): void {
    const cache = new Map<string, Map<number, string>>();
    for (const t of Array.from(this.tracked)) {
      // Sections are processed before they are attached; give them a moment.
      if (!t.heading.isConnected) {
        if (Date.now() - t.born > 10_000) this.tracked.delete(t);
        continue;
      }
      if (path && t.path !== path) continue;
      let numbers = cache.get(t.path);
      if (!numbers) cache.set(t.path, numbers = this.numbersFor(t.path));
      this.apply(t, numbers);
    }
  }

  private numbersFor(path: string): Map<number, string> {
    const file = this.host.app.vault.getAbstractFileByPath(path);
    return numbersFromCache(this.host, file instanceof TFile ? file : null);
  }

  private apply(t: Tracked, numbers: Map<number, string>): void {
    const info = t.ctx.getSectionInfo(t.section);
    const label = info ? numbers.get(info.lineStart) : undefined;
    if (label) t.heading.setAttribute("data-md2pdf-num", label);
    else t.heading.removeAttribute("data-md2pdf-num");
  }
}

// Editor (source mode and live preview)

const refreshNumbers = StateEffect.define<null>();

class NumberWidget extends WidgetType {
  constructor(readonly label: string) {
    super();
  }

  eq(other: NumberWidget): boolean {
    return other.label === this.label;
  }

  toDOM(): HTMLElement {
    const span = activeDocument.createElement("span");
    span.className = "md2pdf-live-num";
    span.textContent = this.label;
    return span;
  }
}

export function editorNumbering(host: LiveNumberingHost): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }

    update(u: ViewUpdate) {
      const forced = u.transactions.some((tr) => tr.reconfigured || tr.effects.some((e) => e.is(refreshNumbers)));
      if (u.docChanged || forced) this.decorations = this.build(u.view);
    }

    build(view: EditorView): DecorationSet {
      const file = view.state.field(editorInfoField, false)?.file ?? null;
      const pattern = livePattern(host, file);
      if (!pattern) return Decoration.none;
      const heads = scanHeadingLines(view.state.doc.toString());
      const labels = computeHeadingNumbers(heads.map((h) => h.level), host.settings.headingNumberingStartLevel, pattern);
      const b = new RangeSetBuilder<Decoration>();
      heads.forEach((h, i) => {
        const label = labels[i];
        if (label === null || hasTypedNumber(h.text)) return;
        const pos = h.from + h.prefix;
        b.add(pos, pos, Decoration.widget({ widget: new NumberWidget(label), side: -1 }));
      });
      return b.finish();
    }
  }, { decorations: (v) => v.decorations });
}

/** Makes every open editor recount, e.g. after a settings or frontmatter change. */
export function refreshEditors(app: App): void {
  app.workspace.iterateAllLeaves((leaf) => {
    if (!(leaf.view instanceof MarkdownView)) return;
    const cm = (leaf.view.editor as unknown as { cm?: EditorView }).cm;
    cm?.dispatch({ effects: refreshNumbers.of(null) });
  });
}
