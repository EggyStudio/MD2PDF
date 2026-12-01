// @vitest-environment happy-dom

// Tests for the MD2PDF additions: figure groups, keep-with-next, columns,
// cover numbering, TOC and cover templates. Layout is faked: each block's
// height comes from a data-h attribute, so page breaks are deterministic.

import { describe, expect, it } from "vitest";
import {
  BAND_CLASS, FIGURE_CLASS, KEEP_CLASS, KEEP_NEXT_CLASS, assembleColumnPages, balanceRun,
  buildBandedPages, buildPageLayouts, extractOutlineEntries, paginateBanded, paginateChildren,
} from "./paginator";
import { compilePattern, groupFigures, isEmphasisOnly, isMediaBlock } from "./figures";
import { strings } from "./i18n";

// Obsidian extends Document with its element helpers; happy-dom has the plain
// DOM, so the few the code under test calls are added here.
const doc = Object.getPrototypeOf(document) as unknown as {
  createEl(tag: string, o?: { cls?: string; text?: string }): HTMLElement;
  createDiv(o?: { cls?: string; text?: string }): HTMLElement;
  createSpan(o?: { cls?: string; text?: string }): HTMLElement;
};
doc.createEl = function (this: Document, tag, o) {
  const el = this.createElement(tag);
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  return el;
};
doc.createDiv = function (this: Document, o) { return doc.createEl.call(this, "div", o); };
doc.createSpan = function (this: Document, o) { return doc.createEl.call(this, "span", o); };

import { formatDefaults } from "./cover";
import { otherLines } from "./cover-fields-modal";
import {
  TOC_PLACEHOLDER, buildTocNodes, collectTocEntries, ensureUniqueHeadingIds, fillTocPageNumbers,
  headingsIn, insertToc, liveTocMarkdown, parseTocBlockOptions, placeTocMarker,
} from "./toc";
import {
  computeHeadingNumbers, effectiveNumberingPattern, formatNumber, numberHeadings, parseNumberingPattern,
  removeTypedHeadingNumbers, resolveNumberingChoice, scanHeadingLines, stripTypedNumber,
} from "./numbering";
import { fromAutoHeadingNumbers, fromAutomaticToc } from "./legacy";
import {
  coverChoiceFromFrontmatter, coverVariables, fillCoverTemplate, findTemplate, formatDate, parseDefaults,
  builtinTemplateRefs,
} from "./cover";
import { parsePageBreak, splitMarkdownSections } from "./markdown";
import { DEFAULT_SETTINGS } from "./settings";

(globalThis as unknown as { activeDocument: Document }).activeDocument = document;
(HTMLElement.prototype as unknown as {
  setCssStyles(this: HTMLElement, styles: Partial<CSSStyleDeclaration>): void;
}).setCssStyles = function (styles) {
  Object.assign(this.style, styles);
};

function root(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html.trim();
  return host;
}

/** Fake measure: sum of data-h over the blocks (a figure sums its parts). */
function heightOf(el: Element): number {
  const own = el.getAttribute("data-h");
  if (own !== null) return parseFloat(own);
  return Array.from(el.children).reduce((h, c) => h + heightOf(c), 0);
}
const measure = (nodes: HTMLElement[]) => nodes.reduce((h, n) => h + heightOf(n), 0);

/** Short page signature: the data-id of each top-level block per page. */
function sig(pages: HTMLElement[][]): string[][] {
  return pages.map((p) => p.map((n) => n.getAttribute("data-id") ?? n.className));
}

const FIG_OPTS = {
  captionPattern: compilePattern(DEFAULT_SETTINGS.figureCaptionPattern),
  notePattern: compilePattern(DEFAULT_SETTINGS.figureNotePattern),
};

describe("figure detection", () => {
  it("knows a paragraph that holds an Obsidian image embed", () => {
    const r = root(`<p><span class="internal-embed image-embed"><img src="x.png"></span></p>`);
    expect(isMediaBlock(r.firstElementChild!)).toBe(true);
  });

  it("does not take a callout for an image", () => {
    const r = root(`<div class="callout"><img src="x.png"></div>`);
    expect(isMediaBlock(r.firstElementChild!)).toBe(false);
  });

  it("knows an italic title line, but not a note that starts in italics", () => {
    const r = root(`<p><em>Prinzip des Gießens</em></p><p><em>Anmerkung.</em> Eigene Darstellung.</p>`);
    expect(isEmphasisOnly(r.children[0])).toBe(true);
    expect(isEmphasisOnly(r.children[1])).toBe(false);
  });
});

describe("groupFigures", () => {
  it("wraps caption, image and note of an APA figure into one block", () => {
    const r = root(`
      <p data-id="t">Text davor.</p>
      <p data-id="c"><strong>Abbildung 3</strong><br><em>Prinzip des Gießens</em></p>
      <p data-id="i"><span class="internal-embed image-embed"><img src="a.png"></span></p>
      <p data-id="n"><em>Anmerkung.</em> Eigene Darstellung nach Bartenschlager et al. (2005, S. 156).</p>
      <p data-id="t2">Text danach.</p>`);
    expect(groupFigures(r, FIG_OPTS)).toBe(1);
    const fig = r.querySelector(`.${FIGURE_CLASS}`)!;
    expect(Array.from(fig.children).map((c) => c.getAttribute("data-id"))).toEqual(["c", "i", "n"]);
    expect(fig.classList.contains(KEEP_CLASS)).toBe(true);
    expect(Array.from(r.children).map((c) => c.getAttribute("data-id") ?? "fig")).toEqual(["t", "fig", "t2"]);
  });

  it("takes the two-paragraph form (label, blank line, title)", () => {
    const r = root(`
      <p data-id="l"><strong>Abbildung 1</strong></p>
      <p data-id="c"><em>Titel</em></p>
      <p data-id="i"><img src="a.png"></p>`);
    groupFigures(r, FIG_OPTS);
    const fig = r.querySelector(`.${FIGURE_CLASS}`)!;
    expect(Array.from(fig.children).map((c) => c.getAttribute("data-id"))).toEqual(["l", "c", "i"]);
  });

  it("takes an italic title alone as caption (Buchseiten style)", () => {
    const r = root(`
      <p data-id="c"><em>Urformen: Art der Fertigung</em></p>
      <p data-id="i"><img src="a.png"></p>
      <p data-id="n"><em>Anmerkung.</em> Eigene Darstellung.</p>`);
    groupFigures(r, FIG_OPTS);
    expect(r.children.length).toBe(1);
  });

  it("leaves a plain text paragraph above an image alone, but keeps the image whole", () => {
    const r = root(`<p data-id="t">Ganz normaler Fließtext mit Punkt.</p><p data-id="i"><img src="a.png"></p>`);
    expect(groupFigures(r, FIG_OPTS)).toBe(0);
    expect(r.children[1].classList.contains(KEEP_CLASS)).toBe(true);
  });

  it("marks a table caption so it does not end a page", () => {
    const r = root(`<p data-id="c"><strong>Tabelle 2</strong></p><p data-id="c2"><em>Titel</em></p><table><tr><td>x</td></tr></table>`);
    groupFigures(r, FIG_OPTS);
    expect(r.children[0].classList.contains(KEEP_NEXT_CLASS)).toBe(true);
    expect(r.children[1].classList.contains(KEEP_NEXT_CLASS)).toBe(true);
  });

  it("does not let two figures share a caption", () => {
    const r = root(`
      <p data-id="c1"><strong>Abbildung 1</strong><br><em>A</em></p>
      <p data-id="i1"><img src="a.png"></p>
      <p data-id="i2"><img src="b.png"></p>`);
    groupFigures(r, FIG_OPTS);
    const figs = r.querySelectorAll(`.${FIGURE_CLASS}`);
    expect(figs.length).toBe(1);
    expect(r.children[1].getAttribute("data-id")).toBe("i2");
  });
});

describe("paginateChildren with figure groups", () => {
  it("moves a whole figure to the next page instead of splitting caption and image", () => {
    const r = root(`
      <div data-id="a" data-h="70"></div>
      <p data-id="c" data-h="10"><strong>Abbildung 1</strong><br><em>T</em></p>
      <p data-id="i" data-h="30"><img src="a.png"></p>
      <p data-id="n" data-h="5"><em>Anmerkung.</em> X</p>`);
    groupFigures(r, FIG_OPTS);
    const { pages, overflowed } = paginateChildren(r, measure, 100);
    expect(overflowed).toBe(false);
    expect(sig(pages)).toEqual([["a"], [`${FIGURE_CLASS} ${KEEP_CLASS}`]]);
  });

  it("dissolves a figure that is taller than a page", () => {
    const r = root(`
      <p data-id="c" data-h="10"><strong>Abbildung 1</strong></p>
      <p data-id="i" data-h="90"><img src="a.png"></p>
      <p data-id="n" data-h="20"><em>Anmerkung.</em> X</p>`);
    groupFigures(r, FIG_OPTS);
    const { pages, overflowed } = paginateChildren(r, measure, 100);
    expect(overflowed).toBe(false);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flat().map((n) => n.getAttribute("data-id"))).toEqual(["c", "i", "n"]);
  });
});

describe("paginateChildren keep-with-next", () => {
  it("moves a heading that would end the page", () => {
    const r = root(`<div data-id="a" data-h="85"></div><h2 data-id="h" data-h="10">H</h2><div data-id="b" data-h="40"></div>`);
    const { pages } = paginateChildren(r, measure, 100, { keepWithNext: true, minFollowPx: 20 });
    expect(sig(pages)).toEqual([["a"], ["h", "b"]]);
  });

  it("keeps an H2 directly followed by H3 together with the text after both", () => {
    const r = root(`<div data-id="a" data-h="70"></div><h2 data-id="h2" data-h="10">A</h2><h3 data-id="h3" data-h="10">B</h3><div data-id="b" data-h="40"></div>`);
    const { pages } = paginateChildren(r, measure, 100, { keepWithNext: true, minFollowPx: 20 });
    expect(sig(pages)).toEqual([["a"], ["h2", "h3", "b"]]);
  });

  it("leaves headings alone when the option is off (upstream behaviour)", () => {
    const r = root(`<div data-id="a" data-h="85"></div><h2 data-id="h" data-h="10">H</h2><div data-id="b" data-h="40"></div>`);
    const { pages } = paginateChildren(r, measure, 100);
    expect(sig(pages)).toEqual([["a", "h"], ["b"]]);
  });

  it("does not loop when a heading starts an empty page", () => {
    const r = root(`<h2 data-id="h" data-h="10">H</h2><div data-id="b" data-h="150"></div>`);
    const { pages, overflowed } = paginateChildren(r, measure, 100, { keepWithNext: true, minFollowPx: 20 });
    expect(overflowed).toBe(true);
    expect(sig(pages)).toEqual([["h"], ["b"]]);
  });
});

describe("assembleColumnPages", () => {
  it("puts two column buckets on one page in reading order", () => {
    const mk = (id: string) => { const d = document.createElement("div"); d.setAttribute("data-id", id); return d; };
    const pages = assembleColumnPages([[mk("a")], [mk("b")], [mk("c")]], 2, 20, 500, true);
    expect(pages.length).toBe(2);
    const cols = pages[0][0].querySelectorAll(".md2pdf-col");
    expect(cols.length).toBe(2);
    expect(cols[0].textContent + cols[1].innerHTML).toContain("data-id=\"b\"");
    expect(pages[0][0].classList.contains("md2pdf-cols-rule")).toBe(true);
    expect(pages[1][0].querySelectorAll(".md2pdf-col")[1].children.length).toBe(0);
  });

  it("is a no-op for one column", () => {
    const b = [[document.createElement("p")]];
    expect(assembleColumnPages(b, 1, 0, 100, false)).toBe(b);
  });
});

describe("page-break syntax", () => {
  it("reads columns and orientation tokens", () => {
    expect(parsePageBreak("/// 2col")).toEqual({ columns: 2 });
    expect(parsePageBreak("/// landscape spalten=3")).toEqual({ orientation: "landscape", columns: 3 });
    expect(parsePageBreak("///")).toEqual({});
    expect(parsePageBreak("/// Fazit")).toBeNull();
  });

  it("carries the column count to later sections", () => {
    const s = splitMarkdownSections("a\n/// 2col\nb\n///\nc\n/// 1col\nd");
    expect(s.map((x) => x.columns)).toEqual([undefined, 2, 2, 1]);
  });
});

describe("buildPageLayouts with a cover", () => {
  const pages = [[], [], [], []].map(() => [document.createElement("p")]);

  it("shows no header, footer or number on the cover and starts counting after it", () => {
    const s = { ...DEFAULT_SETTINGS, headerText: "Kopf", pageNumberFormat: "{{current}} / {{total}}" };
    const layouts = buildPageLayouts(pages, s, "T", undefined, ["cover", "content", "content", "content"]);
    expect(layouts.map((l) => l.displayNumber)).toEqual([null, 1, 2, 3]);
    expect(layouts[0].hasHeader || layouts[0].hasFooter).toBe(false);
    expect(layouts[1].footerRight).toBe("1 / 3");
  });

  it("can count the cover without showing its number", () => {
    const s = { ...DEFAULT_SETTINGS, coverCountsAsPage: true };
    const layouts = buildPageLayouts(pages, s, "T", undefined, ["cover", "content", "content", "content"]);
    expect(layouts.map((l) => l.displayNumber)).toEqual([1, 2, 3, 4]);
    expect(layouts[0].footerRight).toBe("");
    expect(layouts[1].footerRight).toBe("2 / 4");
  });

  it("keeps the upstream rule for a hidden first footer", () => {
    const s = { ...DEFAULT_SETTINGS, showFooterOnFirstPage: false };
    const layouts = buildPageLayouts(pages, s, "T");
    expect(layouts.map((l) => l.displayNumber)).toEqual([null, 1, 2, 3]);
    expect(layouts[1].footerRight).toBe("1 / 3");
  });

  it("leaves cover headings out of the PDF bookmarks", () => {
    const cover = document.createElement("div");
    cover.innerHTML = "<h1>Deckblatt</h1>";
    const body = document.createElement("h2");
    body.textContent = "Kapitel";
    const layouts = buildPageLayouts([[cover], [body]], DEFAULT_SETTINGS, "T", undefined, ["cover", "content"]);
    expect(extractOutlineEntries(layouts).map((e) => e.title)).toEqual(["Kapitel"]);
  });
});

describe("table of contents", () => {
  it("swaps a [TOC] line outside code, without adding page breaks", () => {
    const md = "# T\n\n```\n[TOC]\n```\n\n[TOC]\n\nText";
    const r = placeTocMarker(md, false, true);
    expect(r.placed).toBe(true);
    expect(r.ownSection).toBe(false);
    expect(r.md).toContain("```\n[TOC]\n```");
    expect(r.md).toContain(`\n${TOC_PLACEHOLDER}\n`);
    expect(r.md).not.toContain("///");
  });

  it("accepts the other marker forms and the comment form", () => {
    for (const m of ["[[_TOC_]]", "{{toc}}", "%% toc %%", "[toc]"]) {
      expect(placeTocMarker(`a\n${m}\nb`, false, false).placed).toBe(true);
    }
    expect(placeTocMarker("a\nb", false, false).placed).toBe(false);
  });

  it("puts an automatic TOC first, on its own page when asked", () => {
    const r = placeTocMarker("a\nb", true, true);
    expect(r.md.startsWith(`${TOC_PLACEHOLDER}\n///`)).toBe(true);
    expect(r.ownSection).toBe(true);
  });

  it("replaces a ```table-of-contents block and reads its options", () => {
    const md = [
      "# Titel", "", "Einleitung.", "", "```table-of-contents",
      "title: ## Inhalt", "style: nestedList # TOC style", "minLevel: 2 # from", "maxLevel: 0 # to",
      "exclude: /Anhang/", "```", "///", "", "## 1. Erstes",
    ].join("\n");
    const r = placeTocMarker(md, false, false);
    expect(r.placed).toBe(true);
    expect(r.md).not.toContain("table-of-contents");
    expect(r.md).toContain(`Einleitung.\n\n\n${TOC_PLACEHOLDER}\n\n///`);
    expect(r.options.title).toBe("Inhalt");
    expect(r.options.minLevel).toBe(2);
    expect(r.options.maxLevel).toBeUndefined();
    expect(r.options.exclude!.test("Anhang A")).toBe(true);
  });

  it("leaves a TOC block that is only shown as code in a longer fence", () => {
    const md = "````\n```table-of-contents\n```\n````";
    expect(placeTocMarker(md, false, false).placed).toBe(false);
  });

  it("reads empty block options as unset", () => {
    expect(parseTocBlockOptions(["title: ", "minLevel: 0", "include: "])).toEqual({ title: "" });
  });

  it("numbers headings, builds entries and fills page numbers", () => {
    const s1 = root(`<h1>Titel</h1><h2>Einleitung</h2><p>${TOC_PLACEHOLDER}</p><h3>Ziel</h3>`);
    const s2 = root(`<h2>Einleitung</h2><div class="callout"><h2>Nicht</h2></div>`);
    const roots = [s1, s2];
    ensureUniqueHeadingIds(roots);
    numberHeadings(headingsIn(roots), { startLevel: 2, pattern: "1.1", stripTyped: true });
    expect(s1.querySelector("h3")!.textContent).toBe("1.1 Ziel");
    const entries = collectTocEntries(roots, { minLevel: 2, maxLevel: 3 });
    expect(entries.map((e) => `${e.number}|${e.title}`)).toEqual(["1|Einleitung", "1.1|Ziel", "2|Einleitung"]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(3);

    const nodes = buildTocNodes(document, entries, { title: "Inhaltsverzeichnis", minLevel: 2, maxLevel: 3, leaders: "dotted" });
    expect(insertToc(roots, nodes)).toBe(0);
    expect(s1.querySelector(".md2pdf-toc-title")!.hasAttribute("data-md2pdf-skip")).toBe(true);

    // Page 1 is a cover (uncounted), TOC section on page 2, second section on page 3.
    const cover = document.createElement("div");
    const layouts = buildPageLayouts(
      [[cover], Array.from(s1.children) as HTMLElement[], Array.from(s2.children) as HTMLElement[]],
      DEFAULT_SETTINGS, "T", undefined, ["cover", "content", "content"],
    );
    fillTocPageNumbers(layouts);
    const nums = Array.from(s1.querySelectorAll(".md2pdf-toc-page")).map((e) => e.textContent);
    expect(nums).toEqual(["1", "1", "2"]);
  });

  it("filters entries with include and exclude", () => {
    const r = root(`<h2 id="a">Einleitung</h2><h2 id="b">Anhang A</h2>`);
    expect(collectTocEntries([r], { minLevel: 2, maxLevel: 3, exclude: /Anhang/ }).map((e) => e.title)).toEqual(["Einleitung"]);
  });
});

describe("heading numbering styles", () => {
  const fmt = (pattern: string, chain: number[]) => formatNumber(chain, parseNumberingPattern(pattern)!);

  it("formats chained styles", () => {
    expect(fmt("1.1", [2, 1, 3])).toBe("2.1.3");
    expect(fmt("1.1.", [3, 1])).toBe("3.1.");
    expect(fmt("A.1", [2, 4, 1])).toBe("B.4.1");
    expect(fmt("I.1", [4, 2])).toBe("IV.2");
    expect(fmt("A.A", [1, 27])).toBe("A.AA");
    expect(fmt("a.a", [3])).toBe("c");
  });

  it("formats the outline style with only the own level", () => {
    const g = "A. I. 1. a) aa)";
    expect(fmt(g, [2])).toBe("B.");
    expect(fmt(g, [2, 3])).toBe("III.");
    expect(fmt(g, [1, 1, 4])).toBe("4.");
    expect(fmt(g, [1, 1, 1, 2])).toBe("b)");
    expect(fmt(g, [1, 1, 1, 1, 3])).toBe("cc)");
  });

  it("rejects nonsense patterns", () => {
    expect(parseNumberingPattern("")).toBeNull();
    expect(parseNumberingPattern("x.y")).toBeNull();
  });

  it("reads the choice from frontmatter", () => {
    expect(resolveNumberingChoice("keine", "1.1.")).toBe("");
    expect(resolveNumberingChoice(false, "1.1.")).toBe("");
    expect(resolveNumberingChoice(true, "1.1.")).toBe("1.1.");
    expect(resolveNumberingChoice("Römisch", "1.1.")).toBe("I.1");
    expect(resolveNumberingChoice("gliederung", "1.1.")).toBe("A. I. 1. a) aa)");
    expect(resolveNumberingChoice("I.A.1.", "1.1.")).toBe("I.A.1.");
    expect(resolveNumberingChoice("quatsch", "1.1.")).toBeNull();
    const s = { ...DEFAULT_SETTINGS, headingNumbering: false };
    expect(effectiveNumberingPattern(s, {})).toBe("");
    expect(effectiveNumberingPattern(s, { nummerierung: "ja" })).toBe("1.1.");
    expect(effectiveNumberingPattern({ ...s, headingNumbering: true }, { nummerierung: "keine" })).toBe("");
  });

  it("replaces typed numbers like those of Auto Heading Numbers", () => {
    const r = root(`<h1>Fertigungstechnik</h1><h2>3. Sägen</h2><h3>3.1. Zahnform (Profil)</h3><h3>3.2 Zahnteilung</h3><h2>2024 Rückblick</h2>`);
    numberHeadings(headingsIn([r]), { startLevel: 2, pattern: "1.1.", stripTyped: true });
    expect(Array.from(r.querySelectorAll("h1,h2,h3")).map((h) => h.textContent)).toEqual([
      "Fertigungstechnik", "1. Sägen", "1.1. Zahnform (Profil)", "1.2. Zahnteilung", "2. 2024 Rückblick",
    ]);
  });

  it("keeps typed numbers when told to", () => {
    const r = root(`<h2>3. Sägen</h2>`);
    numberHeadings(headingsIn([r]), { startLevel: 2, pattern: "1.1", stripTyped: false });
    expect(r.textContent).toBe("1 3. Sägen");
  });

  it("restarts the count at each H1 and counts a skipped level as 1", () => {
    const r = root(`<h1>A</h1><h2>x</h2><h4>y</h4><h1>B</h1><h2>z</h2>`);
    numberHeadings(headingsIn([r]), { startLevel: 2, pattern: "1.1", stripTyped: true });
    expect(Array.from(r.querySelectorAll("h2,h4")).map((h) => h.querySelector(".md2pdf-heading-num")!.textContent))
      .toEqual(["1", "1.1.1", "1"]);
  });

  it("only strips real numbering", () => {
    expect(stripTypedNumber("3. Sägen")).toBe("Sägen");
    expect(stripTypedNumber("3.1 Sägen")).toBe("Sägen");
    expect(stripTypedNumber("3D-Druck")).toBe("3D-Druck");
    expect(stripTypedNumber("2024 Rückblick")).toBe("2024 Rückblick");
  });

  it("cleans typed numbers out of Markdown, leaving code, frontmatter and H1 alone", () => {
    const md = "---\ntitle: 1. x\n---\n# 1. Mai\n## 1. Einleitung\n```\n## 2. Code\n```\n### 1.1. Ziel";
    const r = removeTypedHeadingNumbers(md, 2);
    expect(r.count).toBe(2);
    expect(r.md).toBe("---\ntitle: 1. x\n---\n# 1. Mai\n## Einleitung\n```\n## 2. Code\n```\n### Ziel");
  });
});

describe("TOC block title", () => {
  it("treats an empty title as no title, a missing one as the default", () => {
    expect(parseTocBlockOptions(["title: ", "minLevel: 2"]).title).toBe("");
    expect(parseTocBlockOptions(["minLevel: 2"]).title).toBeUndefined();
    expect(parseTocBlockOptions(["title: ## Inhalt"]).title).toBe("Inhalt");
  });
});

describe("numbers shown in Obsidian", () => {
  it("counts the same way as the PDF", () => {
    expect(computeHeadingNumbers([1, 2, 3, 3, 2, 4, 1, 2], 2, "1.1.")).toEqual(
      [null, "1.", "1.1.", "1.2.", "2.", "2.1.1.", null, "1."],
    );
  });

  it("finds heading lines with their offsets, skipping frontmatter and code", () => {
    const md = "---\ntitle: x\n---\n# Titel\n\n## Einleitung\n```\n## kein\n```\n### Ziel\n#Tag";
    const heads = scanHeadingLines(md);
    expect(heads.map((h) => [h.line, h.level, h.text])).toEqual([[3, 1, "Titel"], [5, 2, "Einleitung"], [9, 3, "Ziel"]]);
    const e = heads[1];
    expect(md.slice(e.from, e.from + e.prefix)).toBe("## ");
  });

  it("puts the numbers into the live table of contents", () => {
    const hd = (line: number, level: number, heading: string) => ({ level, heading, position: { start: { line } } as never });
    const md = liveTocMarkdown([hd(0, 2, "A"), hd(4, 3, "B")], { title: "" }, { title: "", minLevel: 2, maxLevel: 6 },
      new Map([[0, "1."], [4, "1.1."]]));
    expect(md).toBe("- [[#A|1. A]]\n\t- [[#B|1.1. B]]");
  });
});

describe("settings taken over from replaced plugins", () => {
  it("maps Auto Heading Numbers to export numbering", () => {
    const d = { skipTopLevel: true, firstLevel: 1, styleLevel1: "1", styleLevelOther: "1", separator: ".", off: false };
    expect(fromAutoHeadingNumbers(d)).toEqual({
      headingNumbering: true, headingNumberingStartLevel: 2, headingNumberingStyle: "1.1.",
    });
    expect(fromAutoHeadingNumbers({ ...d, styleLevel1: "I", separator: "" }).headingNumberingStyle).toBe("I.1");
    expect(fromAutoHeadingNumbers({ ...d, styleLevel1: "I", styleLevelOther: "a" })).toMatchObject({
      headingNumberingStyle: "custom", headingNumberingCustom: "I.a.",
    });
    expect(fromAutoHeadingNumbers({ off: true })).toEqual({});
  });

  it("maps Automatic Table Of Contents defaults", () => {
    expect(fromAutomaticToc({ defaultTitle: "## Inhaltsverzeichnis", defaultMinLevel: 2, defaultMaxLevel: 0 }))
      .toEqual({ tocTitle: "Inhaltsverzeichnis", tocMinLevel: 2, tocMaxLevel: 6 });
  });
});

describe("live table of contents", () => {
  const h = (level: number, heading: string) => ({ level, heading, position: {} as never });
  const d = { title: "Inhaltsverzeichnis", minLevel: 2, maxLevel: 6 };

  it("lists headings as nested links under the title", () => {
    const md = liveTocMarkdown([h(1, "T"), h(2, "1. A"), h(3, "1.1. B [x]"), h(2, "C|D")], {}, d);
    expect(md).toBe("## Inhaltsverzeichnis\n\n- [[#1. A|1. A]]\n\t- [[#1.1. B x|1.1. B \\[x\\]]]\n- [[#C D|C-D]]");
  });

  it("honours block options", () => {
    const md = liveTocMarkdown([h(2, "A"), h(3, "B"), h(2, "C")], { title: "## Inhalt", maxLevel: 2, style: "nestedOrderedList" }, d);
    expect(md).toBe("## Inhalt\n\n1. [[#A|A]]\n1. [[#C|C]]");
  });
});

describe("cover templates", () => {
  const now = new Date(2026, 11, 1);

  it("formats dates, naming the month in the language it is given", () => {
    expect(formatDate(now, "DD.MM.YYYY")).toBe("01.12.2026");
    expect(formatDate(now, "D MMMM YYYY")).toBe("1 December 2026");
    expect(formatDate(now, "D. MMMM YYYY", strings("de").months)).toBe("1. Dezember 2026");
  });

  it("merges defaults, frontmatter and aliases", () => {
    const v = coverVariables({ Titel: "Fertigungstechnik", fach: ["TBKF"] }, "Datei", parseDefaults("autor: A. B.\nbetrieb: Firma"), now);
    expect(v.title).toBe("Fertigungstechnik");
    expect(v.author).toBe("A. B.");
    expect(v.fach).toBe("TBKF");
    expect(v.date).toBe("01.12.2026");
  });

  it("fills placeholders, sections, images and fill lines, escaping values", () => {
    const tpl = "{{fill}}\n<div>{{title}}</div>\n{{#untertitel}}<div>{{untertitel}}</div>{{/untertitel}}\n{{^autor}}<i>ohne</i>{{/autor}}\n{{img:logo}}\n{{date:YYYY}}";
    const out = fillCoverTemplate(tpl, { title: "A <b>", logo: "[[logo.png|120]]" }, (p) => p === "logo.png" ? "app://logo" : null, now);
    expect(out).toContain('<div class="md2pdf-fill"></div>');
    expect(out).toContain("<div>A &lt;b&gt;</div>");
    expect(out).not.toContain("untertitel");
    expect(out).toContain("<i>ohne</i>");
    expect(out).toContain('<img class="md2pdf-cover-img" src="app://logo" width="120" alt="">');
    expect(out).toContain("2026");
    // The dropped section leaves no blank line inside the HTML block.
    expect(out).not.toMatch(/\n\s*\n/);
  });

  it("reads the cover choice from frontmatter", () => {
    expect(coverChoiceFromFrontmatter({ deckblatt: "Bericht" })).toBe("Bericht");
    expect(coverChoiceFromFrontmatter({ deckblatt: "keins" })).toBe("");
    expect(coverChoiceFromFrontmatter({ cover: "[[Vorlagen/Deckblätter/Schlicht]]" })).toBe("Vorlagen/Deckblätter/Schlicht");
    expect(coverChoiceFromFrontmatter({})).toBeNull();
  });

  it("finds templates by name, path or id, preferring the vault copy", () => {
    const refs = [...builtinTemplateRefs("en"), { id: "vault:Covers/Plain.md", name: "Plain" }];
    expect(findTemplate("plain", refs)!.id).toBe("vault:Covers/Plain.md");
    expect(findTemplate("Covers/Plain", refs)!.id).toBe("vault:Covers/Plain.md");
    expect(findTemplate("builtin:report", refs)!.name).toBe("Report");
    expect(findTemplate("nothing of the kind", refs)).toBeNull();
  });
});

// Full-width bands

describe("paginateBanded", () => {
  /** A section of blocks: "band:40" is a full-width block 40 px tall, "30" an
   *  ordinary block of that height. */
  const section = (specs: string[]): HTMLElement => {
    const root = document.createElement("div");
    for (const spec of specs) {
      const band = spec.startsWith("band:");
      const el = document.createElement("div");
      el.setAttribute("data-h", band ? spec.slice(5) : spec);
      if (band) el.setAttribute("data-band", "1");
      root.appendChild(el);
    }
    return root;
  };
  const isBand = (el: HTMLElement) => el.hasAttribute("data-band");
  /** Column width halves a block's height; the full measure keeps it. */
  const full = (nodes: HTMLElement[]) => nodes.reduce((sum, n) => sum + measure([n]), 0);
  const col = (nodes: HTMLElement[]) => full(nodes);

  const run = (specs: string[], opts: Record<string, unknown> = {}) =>
    paginateBanded(section(specs), col, full, {
      columns: 2, contentHeightPx: 100, isBand, minStripPx: 10, ...opts,
    });

  it("keeps text, band and text on one page when they fit", () => {
    const { pages, overflowed } = run(["20", "20", "band:30", "20", "20"]);
    expect(overflowed).toBe(false);
    expect(pages).toHaveLength(1);
    expect(pages[0].map((r) => r.kind)).toEqual(["columns", "band", "columns"]);
    // 2 × 20 px of text, evened out: 20 px in each column rather than 40 in one.
    expect(pages[0][0]).toMatchObject({ height: 20 });
    expect(pages[0][1]).toMatchObject({ height: 30 });
  });

  it("fills both columns before the text moves on", () => {
    const { pages } = run(["90", "90", "90"]);
    expect(pages).toHaveLength(2);
    expect(pages[0][0].kind).toBe("columns");
    const strip = pages[0][0] as { buckets: HTMLElement[][] };
    expect(strip.buckets).toHaveLength(2);
    expect(pages[1][0]).toMatchObject({ kind: "columns" });
  });

  it("evens the text out so the band fits under it", () => {
    const { pages } = run(["30", "30", "30", "30", "band:35"]);
    expect(pages).toHaveLength(1);
    expect(pages[0].map((r) => r.kind)).toEqual(["columns", "band"]);
    expect(pages[0][0]).toMatchObject({ height: 60 });
  });

  it("moves a band that no longer fits to the next page", () => {
    const { pages } = run(["80", "band:40"]);
    expect(pages).toHaveLength(2);
    expect(pages[0].map((r) => r.kind)).toEqual(["columns"]);
    expect(pages[1].map((r) => r.kind)).toEqual(["band"]);
  });

  it("reports a band taller than the page", () => {
    const { pages, overflowed } = run(["band:140"]);
    expect(overflowed).toBe(true);
    expect(pages).toHaveLength(1);
  });

  it("starts a new page when only a sliver is left under a band", () => {
    const { pages } = run(["band:95", "40"]);
    expect(pages).toHaveLength(2);
    expect(pages[0].map((r) => r.kind)).toEqual(["band"]);
    expect(pages[1].map((r) => r.kind)).toEqual(["columns"]);
  });

  it("without a band behaves like the plain column layout", () => {
    const { pages } = run(["30", "30"]);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toHaveLength(1);
  });
});

describe("balanceRun", () => {
  const blocks = (heights: number[]): HTMLElement[] => heights.map((h) => {
    const el = document.createElement("div");
    el.setAttribute("data-h", String(h));
    return el;
  });

  it("evens the columns out instead of filling the first one", () => {
    const pages = balanceRun(blocks([30, 30, 30, 30]), measure, 2, 100);
    expect(pages).not.toBeNull();
    expect(pages).toHaveLength(2);
    expect(measure(pages![0])).toBe(60);
    expect(measure(pages![1])).toBe(60);
  });

  it("gives up when nothing short of the room left fits", () => {
    // One block of 90 cannot be split, so no height under 90 holds the run.
    expect(balanceRun(blocks([90, 10]), measure, 2, 95, {}, 2)).toBeNull();
  });

  it("does nothing in a single column", () => {
    expect(balanceRun(blocks([30, 30]), measure, 1, 100)).toBeNull();
  });
});

describe("buildBandedPages", () => {
  it("writes a band as itself and a strip as a column grid of its height", () => {
    const band = document.createElement("div");
    const a = document.createElement("p");
    const b = document.createElement("p");
    const nodes = buildBandedPages(
      [[{ kind: "band", node: band, height: 30 }, { kind: "columns", buckets: [[a], [b]], height: 60 }]],
      2, 20, false, 12,
    );
    expect(nodes).toHaveLength(1);
    expect(nodes[0][0]).toBe(band);
    expect(band.classList.contains(BAND_CLASS)).toBe(true);
    const grid = nodes[0][1];
    expect(grid.classList.contains("md2pdf-cols")).toBe(true);
    expect(grid.style.height).toBe("60px");
    expect(grid.querySelectorAll(".md2pdf-col")).toHaveLength(2);
  });

  it("keeps the band gap under every row but the last", () => {
    const band = document.createElement("div");
    const p = document.createElement("p");
    const nodes = buildBandedPages(
      [[{ kind: "band", node: band, height: 30 }, { kind: "columns", buckets: [[p]], height: 60 }]],
      2, 20, false, 12,
    );
    expect(nodes[0][0].style.marginBottom).toBe("12px");
    expect(nodes[0][1].style.marginBottom).toBe("0px");
  });
});

describe("cover fields", () => {
  it("writes the known fields in order and keeps the rest", () => {
    const text = formatDefaults({ course: "Mechatronics", author: "A. B.", motto: "Per aspera" });
    expect(text).toBe("author: A. B.\ncourse: Mechatronics\nmotto: Per aspera");
  });

  it("leaves out a field with nothing in it", () => {
    expect(formatDefaults({ author: "A. B.", school: "  " })).toBe("author: A. B.");
  });

  it("reads back what it wrote", () => {
    const values = { author: "A. B.", organization: "Works", motto: "Per aspera" };
    expect(parseDefaults(formatDefaults(values))).toEqual(values);
  });

  it("hands the lines no named row covers to the free field", () => {
    expect(otherLines("author: A. B.\nmotto: Per aspera\n")).toBe("motto: Per aspera");
  });
});
