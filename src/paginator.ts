// Pagination engine + PDF outline (bookmarks).
//
// Takes rendered HTML sections and distributes their block children into
// page-height buckets, splitting oversized elements by natural unit (line,
// row, list item, word/character). Also builds the per-page header/footer
// text (buildPageLayouts) and, for export, injects a bookmark tree into the
// finished PDF bytes derived from the same paginated headings. This is one
// self-contained algorithm, nothing here talks to Obsidian or the DOM
// outside of measuring already-rendered elements.

import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber } from "pdf-lib";
import { PDFExportSettings } from "./settings";

/** One entry in the PDF outline/bookmark tree, extracted from the heading nodes. */
export interface OutlineEntry {
  title: string;
  level: number; // 1 to 6 matching H1 to H6
  page:  number; // 1-indexed page number in the exported PDF
}

export interface PageGeometry {
  orientation: "portrait" | "landscape";
  pw: number;
  ph: number;
  contentW: number;
  contentH: number;
  /** Distance from the page top to the content box. Unset: margin + header band. */
  contentTop?: number;
}

/** What a page holds. Cover pages get no header, footer or page number. */
export type PageKind = "cover" | "toc" | "content";

export interface PageLayout {
  pageNodes: HTMLElement[];
  pageNum: number;
  totalPages: number;
  pageShowsHeader: boolean;
  pageShowsFooter: boolean;
  hasHeader: boolean;
  hasFooter: boolean;
  headerLeft: string;
  headerCenter: string;
  headerRight: string;
  footerLeft: string;
  footerRight: string;
  footerCenter: string;
  orientation?: "portrait" | "landscape";
  pw?: number;
  ph?: number;
  contentW?: number;
  contentH?: number;
  contentTop?: number;
  kind: PageKind;
  /** The number this page carries in the page count, or null when it is not counted. */
  displayNumber: number | null;
}

// Shared measurement helpers

const INLINE_SPLIT_TAGS = new Set(["P", "LI", "BLOCKQUOTE", "TD", "TH"]);

const BLOCK_TAGS = new Set([
  "P", "DIV", "SECTION", "ARTICLE", "ASIDE", "NAV", "HEADER", "FOOTER",
  "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH",
  "PRE", "BLOCKQUOTE", "HR", "IMG",
  "H1", "H2", "H3", "H4", "H5", "H6",
]);

// PRE is absent, it gets its own line-based splitter.
const UNSPLITTABLE_TAGS = new Set([
  "CODE", "IMG", "HR", "H1", "H2", "H3", "H4", "H5", "H6",
]);

// Classes set by figures.ts before pagination. KEEP marks a block that must not
// be split across pages; FIGURE is a group of caption, image and note that is
// kept whole unless it is taller than a page on its own; KEEP_NEXT marks a
// block (like a table caption) that must not end a page.
export const KEEP_CLASS = "md2pdf-keep";
export const KEEP_NEXT_CLASS = "md2pdf-keep-next";
export const FIGURE_CLASS = "md2pdf-figure";

// 2px guards against sub-pixel rendering differences between the light-DOM
// paginator sandbox and the shadow DOM preview context.
const HEIGHT_EPS = 2;

function measureNodesHeight(nodes: HTMLElement[], measureEl: HTMLElement): number {
  measureEl.empty();
  for (const node of nodes) measureEl.appendChild(node.cloneNode(true));
  return measureEl.getBoundingClientRect().height;
}

function makeFitFn(
  currentPage: HTMLElement[],
  measureEl: HTMLElement,
  contentHeightPx: number,
): (node: HTMLElement) => boolean {
  return (node: HTMLElement) =>
    measureNodesHeight([...currentPage, node], measureEl) <= contentHeightPx - HEIGHT_EPS;
}

// Inline (text) splitter

function trimLeadingWhitespace(el: HTMLElement): void {
  const walker = activeDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const trimmed = (node.textContent ?? "").replace(/^\s+/, "");
    if (trimmed !== node.textContent) node.textContent = trimmed;
    if (trimmed.length > 0) break;
  }
}

function buildInlineSplitAt(
  el: HTMLElement,
  splitOffset: number,
  trimSecond = true,
): [HTMLElement, HTMLElement] | null {
  const walker = activeDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let count = 0;
  let target: Text | null = null;
  let localOffset = 0;

  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const len = node.textContent?.length ?? 0;
    if (count + len >= splitOffset) {
      target = node;
      localOffset = splitOffset - count;
      break;
    }
    count += len;
  }

  if (!target) return null;

  const range1 = activeDocument.createRange();
  range1.selectNodeContents(el);
  range1.setEnd(target, localOffset);

  const range2 = activeDocument.createRange();
  range2.selectNodeContents(el);
  range2.setStart(target, localOffset);

  const first = el.cloneNode(false) as HTMLElement;
  first.appendChild(range1.cloneContents());

  const second = el.cloneNode(false) as HTMLElement;
  second.appendChild(range2.cloneContents());
  if (trimSecond) trimLeadingWhitespace(second);

  return [first, second];
}

function getWordBoundaryOffsets(text: string): number[] {
  const offsets: number[] = [];
  const re = /\s+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    if (match.index > 0 && match.index < text.length) offsets.push(match.index);
  }
  return offsets;
}

function splitInlineElement(
  el: HTMLElement,
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const text = el.textContent ?? "";
  if (text.length < 2) return null;

  // First attempt: binary-search for the latest word boundary that fits.
  const offsets = getWordBoundaryOffsets(text);
  if (offsets.length > 0) {
    let lo = 0, hi = offsets.length - 1, bestIdx = -1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const split = buildInlineSplitAt(el, offsets[mid]);
      if (!split) { hi = mid - 1; continue; }
      if (fits(split[0])) { bestIdx = mid; lo = mid + 1; }
      else                { hi = mid - 1; }
    }
    if (bestIdx >= 0) return buildInlineSplitAt(el, offsets[bestIdx]);
    if (!forceSplit) return null;
  }

  // Fallback: character-level binary search, for an oversized single word that
  // has no boundary to break at. Only worth it when progress depends on the cut
  //, a word broken across a page reads as a typo, so cutting one merely to use
  // up leftover room is worse than letting the item start on the next page.
  if (!forceSplit) return null;
  let lo = 1, hi = text.length - 1, best = 0;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const split = buildInlineSplitAt(el, mid);
    if (!split) { hi = mid - 1; continue; }
    if (fits(split[0])) { best = mid; lo = mid + 1; }
    else                { hi = mid - 1; }
  }
  return best > 0 ? buildInlineSplitAt(el, best) : null;
}

// List splitter

function buildListWithItems(listEl: HTMLElement, items: HTMLElement[], startAt?: number): HTMLElement {
  const clone = listEl.cloneNode(false) as HTMLElement;
  // Preserve OL numbering across page breaks.
  if (listEl.tagName === "OL" && startAt !== undefined && startAt > 1) {
    (clone as HTMLOListElement).start = startAt;
  }
  for (const item of items) clone.appendChild(item.cloneNode(true));
  return clone;
}

function isListElement(node: Node): boolean {
  return (
    node.nodeType === Node.ELEMENT_NODE &&
    ((node as HTMLElement).tagName === "UL" || (node as HTMLElement).tagName === "OL")
  );
}

/**
 * Cuts inside the item at `itemIndex`, which is too tall for the space left on
 * the page.
 *
 * A list whose only top-level item owns everything below it has no cut point of
 * its own, and that is exactly what any tab-indented outline produces, since
 * every later bullet becomes a descendant of the first. Without descending into
 * the item such a list is atomic: it cannot fit and cannot be split, so
 * `paginateEl` places it whole and the page's `overflow: hidden` silently
 * discards everything past the page edge.
 *
 * `itemIndex` is 0 when nothing before it could be placed (the page is empty, or
 * the item alone is taller than a page) and `fitCount` when the earlier items
 * filled part of the page. In the second case the cut is what keeps the rest of
 * the page from being wasted: an item boundary alone would leave the leftover
 * empty, and a nested bullet is a whole subtree, so the hole can be most of a
 * page, which is the gap issue #55's first fix left behind on every page where
 * a section of nested bullets ended.
 *
 * Two shapes to cut, depending on where the height is:
 *
 * - the item holds a nested list, so cut that at an item boundary and re-open the
 *   item around both halves;
 * - the item is a leaf, so the oversized thing is its own text and the text is
 *   split directly.
 *
 * Either way the continuation is marker-less. A bullet broken across a page shows
 * no marker on the fragment that runs on, that is what a browser does when it
 * fragments a list item itself, and the marker's behaviour under fragmentation is
 * otherwise undefined in CSS, so reproducing it is the only dependable choice.
 */
function splitOversizedListItem(
  listEl: HTMLElement,
  items: HTMLElement[],
  existingStart: number,
  itemIndex: number,
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const item = items[itemIndex];

  /** The list as the page holding this item's first half sees it: the items that
   *  already fit, whole, then the fragment. */
  const head = (firstItem: HTMLElement): HTMLElement =>
    buildListWithItems(listEl, [...items.slice(0, itemIndex), firstItem], existingStart);
  /** The continuation: this item's remainder, then the siblings it used to
   *  precede. It resumes at the cut item's own number, because the remainder
   *  takes that number's slot, `list-style: none` hides the marker but the item
   *  still counts, so starting one later would number the sibling after it wrong. */
  const tail = (secondItem: HTMLElement): HTMLElement =>
    buildListWithItems(
      listEl,
      [secondItem, ...items.slice(itemIndex + 1)],
      existingStart + itemIndex,
    );

  const children = Array.from(item.childNodes);
  const nestedIdx = children.findIndex(isListElement);

  if (nestedIdx < 0) {
    const split = splitInlineElement(item, (first) => fits(head(first)), forceSplit);
    if (!split) return null;
    split[1].setCssStyles({ listStyle: "none" });
    return [head(split[0]), tail(split[1])];
  }

  const nested = children[nestedIdx] as HTMLElement;

  /** Rebuilds the item around `content`, keeping the item's own children on one
   *  side of the cut, ahead of it in the first fragment, after it in the
   *  continuation, and dropped entirely from the continuation's own text. */
  const buildItem = (content: HTMLElement, continuation: boolean): HTMLElement => {
    const itemClone = item.cloneNode(false) as HTMLElement;
    if (continuation) itemClone.setCssStyles({ listStyle: "none" });
    else for (const node of children.slice(0, nestedIdx)) itemClone.appendChild(node.cloneNode(true));
    itemClone.appendChild(content);
    if (continuation) {
      for (const node of children.slice(nestedIdx + 1)) itemClone.appendChild(node.cloneNode(true));
    }
    return itemClone;
  };

  // What actually gets measured and placed is always the wrapped fragment, never
  // the bare nested list, the ancestor chain's own height counts towards the fit.
  const nestedSplit = splitListElement(
    nested,
    (fragment) => fits(head(buildItem(fragment, false))),
    forceSplit,
  );
  if (!nestedSplit) return null;

  const firstHalf = buildItem(nestedSplit[0], false);
  // A nested splitter that had to force progress hands back a fragment its own
  // `fits` rejected, that is the point of the force-move path. Placing it here
  // would put a page out that is too tall, and a page clips rather than flows, so
  // report no cut instead: this level falls back to its own item boundary, which
  // was measured.
  if (!fits(head(firstHalf))) return null;
  return [head(firstHalf), tail(buildItem(nestedSplit[1], true))];
}

/**
 * Splits a list across a page boundary, at the deepest point it can.
 *
 * Cut points are item boundaries, and the page is filled up to the one it stops
 * at by cutting into that item in turn, the leftover an item boundary leaves is
 * as tall as the item itself, which for a nested bullet is a whole subtree. When
 * the list has no usable boundary at all, a single top-level item, or a first
 * item too tall for a whole page, it cuts inside that item instead of giving up,
 * so a list is atomic only when its oversized content has no break point at all
 * (one unbreakable word, an image).
 *
 * Exported for direct testing: `fits` is injectable, so the choice of where to
 * cut can be exercised without real layout.
 */
export function splitListElement(
  listEl: HTMLElement,
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const items = Array.from(listEl.children).filter(
    (c) => (c as HTMLElement).tagName === "LI",
  ) as HTMLElement[];
  if (items.length === 0) return null;

  // Respect an existing start attribute on continuation fragments.
  const existingStart = listEl.tagName === "OL"
    ? ((listEl as HTMLOListElement).start ?? 1)
    : 1;

  let fitCount = 0;
  for (let i = 0; i < items.length; i++) {
    if (fits(buildListWithItems(listEl, items.slice(0, i + 1), existingStart))) fitCount = i + 1;
    else break;
  }

  if (fitCount > 0 && fitCount < items.length) {
    // The boundary is not the end of it: whatever room is left stays empty, and
    // with nested bullets the item that follows is a whole subtree, so the hole
    // can be most of a page. A browser carries that item over and cuts it where
    // the page ends, so do the same before settling for the boundary.
    const filled = splitOversizedListItem(listEl, items, existingStart, fitCount, fits, forceSplit);
    if (filled) return filled;

    return [
      buildListWithItems(listEl, items.slice(0, fitCount), existingStart),
      // Second fragment starts at existingStart + fitCount so numbering is continuous.
      buildListWithItems(listEl, items.slice(fitCount), existingStart + fitCount),
    ];
  }

  // Everything fits this page, nothing to cut.
  if (fitCount >= items.length) return null;

  // fitCount === 0: not even the first item fits. When that item owns a nested
  // list, cut inside it: the cut still lands on an item boundary, one level
  // down, so a half-empty page gets filled instead of flushed and the rest of
  // the list stays reachable. `forceSplit` passes through, so a page with no
  // room for even one nested item still falls through to the flush below.
  const descended = splitOversizedListItem(listEl, items, existingStart, 0, fits, forceSplit);
  if (descended) return descended;

  // Nothing nested to cut into. Flush a non-empty page and retry the list
  // against a full one before giving up on it.
  if (!forceSplit) return null;

  // Move the first item forward anyway so the rest of the list still reaches a
  // later page.
  if (items.length < 2) return null;
  return [
    buildListWithItems(listEl, items.slice(0, 1), existingStart),
    buildListWithItems(listEl, items.slice(1), existingStart + 1),
  ];
}

// Table splitter

function buildTableWithRows(tableEl: HTMLTableElement, rows: HTMLTableRowElement[]): HTMLTableElement {
  const clone = tableEl.cloneNode(false) as HTMLTableElement;
  const caption = tableEl.querySelector("caption");
  if (caption) clone.appendChild(caption.cloneNode(true));
  const colgroup = tableEl.querySelector("colgroup");
  if (colgroup) clone.appendChild(colgroup.cloneNode(true));
  if (tableEl.tHead) clone.appendChild(tableEl.tHead.cloneNode(true));
  const tbody = createEl("tbody");
  for (const row of rows) tbody.appendChild(row.cloneNode(true));
  clone.appendChild(tbody);
  return clone;
}

/** Rebuilds `row` with `contents` as its cells, in order. */
function buildRowWithCells(row: HTMLTableRowElement, contents: HTMLElement[]): HTMLTableRowElement {
  const clone = row.cloneNode(false) as HTMLTableRowElement;
  for (const cell of contents) clone.appendChild(cell);
  return clone;
}

/** The row's cells, either whole or blanked. A blanked cell keeps its attributes
 *  so the column it occupies does not collapse. */
function rowCells(row: HTMLTableRowElement, blank: boolean): HTMLElement[] {
  return Array.from(row.cells).map(
    (cell) => (blank ? cell.cloneNode(false) : cell.cloneNode(true)) as HTMLElement,
  );
}

/** The table's column widths in px, read from a row that spans no columns ,
 *  column widths are a property of the table, so any such row carries the real
 *  ones. Null when no row qualifies (a `<colspan>` anywhere means the plain widths
 *  are not recoverable this way), or when the table is not laid out and every
 *  width reads zero. */
function columnWidths(tableEl: HTMLTableElement): number[] | null {
  for (const row of Array.from(tableEl.rows)) {
    const cells = Array.from(row.cells);
    if (cells.length === 0 || cells.some((c) => c.colSpan !== 1)) continue;
    const widths = cells.map((c) => c.getBoundingClientRect().width);
    return widths.every((w) => w > 0) ? widths : null;
  }
  return null;
}

/** The row rebuilt with the table's column widths pinned, so a cell measured on
 *  its own still wraps at the width it really gets. */
function buildPinnedRowTable(
  tableEl: HTMLTableElement,
  row: HTMLTableRowElement,
  contents: HTMLElement[],
  widths: number[],
): HTMLTableElement {
  const clone = tableEl.cloneNode(false) as HTMLTableElement;
  clone.setCssStyles({ tableLayout: "fixed" });
  const colgroup = createEl("colgroup");
  for (const width of widths) {
    const col = createEl("col");
    col.style.width = `${width}px`;
    colgroup.appendChild(col);
  }
  clone.appendChild(colgroup);
  if (tableEl.tHead) clone.appendChild(tableEl.tHead.cloneNode(true));
  const tbody = createEl("tbody");
  tbody.appendChild(buildRowWithCells(row, contents));
  clone.appendChild(tbody);
  return clone;
}

/**
 * Cuts a row by cutting every cell that is too tall for the page.
 *
 * A row is exactly as tall as its tallest cell, because cells sit side by side.
 * So a row holding two cells that each exceed a page cannot be fixed by cutting
 * one of them, the other still bounds the row, and every cell has to be measured
 * and cut on its own.
 *
 * Measuring one cell means getting the others out of the way, and simply emptying
 * them changes the table's layout: a lone cell lays out across the full table
 * width, roughly halving its height and putting the cut twice as far along. So the
 * real column widths are pinned first with `table-layout: fixed` and a
 * `<colgroup>`, which makes emptying the neighbours harmless, the candidate wraps
 * at the width it really gets.
 */
function splitRowCuttingEveryCell(
  tableEl: HTMLTableElement,
  rows: HTMLTableRowElement[],
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const row = rows[0];
  const cells = Array.from(row.cells);
  if (cells.length === 0) return null;

  const widths = columnWidths(tableEl);
  if (!widths) return null;

  const head: HTMLElement[] = [];
  const tail: HTMLElement[] = [];
  let cut = 0;

  for (let i = 0; i < cells.length; i++) {
    /** This cell alone in the row: the other columns are blank, and the pinned
     *  widths keep that from changing how the candidate wraps. */
    const alone = (content: HTMLElement) =>
      buildPinnedRowTable(
        tableEl,
        row,
        cells.map((cell, j) => (j === i ? content : (cell.cloneNode(false) as HTMLElement))),
        widths,
      );

    if (fits(alone(cells[i].cloneNode(true) as HTMLElement))) {
      // Fits the page on its own, so it is shown whole and its column goes empty
      // on the continuation, which is what a browser does when it fragments a row.
      head.push(cells[i].cloneNode(true) as HTMLElement);
      tail.push(cells[i].cloneNode(false) as HTMLElement);
      continue;
    }

    const split = splitInlineElement(cells[i], (first) => fits(alone(first)), forceSplit);
    // A cell with no break point leaves the row too tall whatever the others do,
    // so the whole cut fails and the caller falls back.
    if (!split) return null;
    head.push(split[0]);
    tail.push(split[1]);
    cut++;
  }

  if (cut === 0) return null;
  return [
    buildTableWithRows(tableEl, [buildRowWithCells(row, head)]),
    buildTableWithRows(tableEl, [buildRowWithCells(row, tail), ...rows.slice(1)]),
  ];
}

/**
 * Cuts a row at a single cell, measured against the row as it really is.
 *
 * The fallback for tables `splitRowCuttingEveryCell` cannot pin: a `<colspan>`
 * leaves no row carrying the plain column widths, and an unlaid-out table reports
 * every width as zero. It needs no pinning because it never isolates a cell, but
 * it can only cut one, so a row with two oversized cells gets no split from it.
 */
function splitRowCuttingOneCell(
  tableEl: HTMLTableElement,
  rows: HTMLTableRowElement[],
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const row = rows[0];
  const cells = Array.from(row.cells);
  if (cells.length === 0) return null;

  for (let i = 0; i < cells.length; i++) {
    // Measured with every cell present, so the candidate wraps at the column
    // width it really gets.
    const split = splitInlineElement(
      cells[i],
      (first) => {
        const contents = rowCells(row, false);
        contents[i] = first;
        return fits(buildTableWithRows(tableEl, [buildRowWithCells(row, contents)]));
      },
      forceSplit,
    );
    if (!split) continue;

    const head = rowCells(row, false);
    head[i] = split[0];
    const tail = rowCells(row, true);
    tail[i] = split[1];
    return [
      buildTableWithRows(tableEl, [buildRowWithCells(row, head)]),
      buildTableWithRows(tableEl, [buildRowWithCells(row, tail), ...rows.slice(1)]),
    ];
  }
  return null;
}

/**
 * Cuts inside a table's first row, which is too tall to fit a page even alone.
 *
 * The row splitter cuts between rows only, so a table whose height sits inside one
 * row, a single-row table, or one oversized row among short ones, has no cut
 * point of its own and is atomic: it cannot fit and cannot be split, so
 * `paginateEl` places it whole and the page's `overflow: hidden` discards the
 * overflow. A browser in normal flow continues such a row onto the next page and
 * repeats the header, which is what this reproduces; `buildTableWithRows` already
 * re-clones the `<thead>` into every fragment, so the header needs nothing here.
 */
function splitOversizedTableRow(
  tableEl: HTMLTableElement,
  rows: HTMLTableRowElement[],
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  return (
    splitRowCuttingEveryCell(tableEl, rows, fits, forceSplit) ??
    splitRowCuttingOneCell(tableEl, rows, fits, forceSplit)
  );
}

/**
 * Splits a table across a page boundary, at the deepest point it can.
 *
 * Cut points are row boundaries. When the table has no usable one, a single row,
 * or a first row too tall for a whole page, it cuts inside that row instead of
 * giving up, so a table is atomic only when the oversized cell has no break point
 * at all (one unbreakable word, an image).
 *
 * Exported for direct testing: `fits` is injectable, so the choice of where to
 * cut can be exercised without real layout.
 */
export function splitTableElement(
  tableEl: HTMLTableElement,
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const body = tableEl.tBodies[0];
  const rows = body
    ? Array.from(body.rows)
    : Array.from(tableEl.rows).filter((r) => r.parentElement?.tagName !== "THEAD");
  if (rows.length === 0) return null;

  let fitCount = 0;
  for (let i = 0; i < rows.length; i++) {
    if (fits(buildTableWithRows(tableEl, rows.slice(0, i + 1)))) fitCount = i + 1;
    else break;
  }

  if (fitCount > 0 && fitCount < rows.length) {
    return [
      buildTableWithRows(tableEl, rows.slice(0, fitCount)),
      buildTableWithRows(tableEl, rows.slice(fitCount)),
    ];
  }

  // Everything fits this page, nothing to cut.
  if (fitCount >= rows.length) return null;

  // fitCount === 0: not even the first row fits. When its height sits inside one
  // cell, cut that cell so the page is filled and the rest of the table stays
  // reachable, rather than committing a row that cannot fit.
  const descended = splitOversizedTableRow(tableEl, rows, fits, forceSplit);
  if (descended) return descended;

  // Nothing to cut inside the row. Flush a non-empty page and retry against a
  // full one before giving up.
  if (!forceSplit) return null;

  // Move the first row forward anyway so the rest of the table still reaches a
  // later page.
  if (rows.length < 2) return null;
  return [
    buildTableWithRows(tableEl, rows.slice(0, 1)),
    buildTableWithRows(tableEl, rows.slice(1)),
  ];
}

// PRE splitter
// Splits a code block by line. When a <code> child is present (true for all
// fenced code blocks), buildInlineSplitAt's Range-based split preserves the
// nested Prism `.token.*` span structure across the break.

/** Character offsets (within the element's full text content) marking the
 *  start of the line *after* each line, i.e. valid split points. */
function getLineEndOffsets(lines: string[]): number[] {
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offset += line.length + 1; // +1 for the newline separating this line from the next
    offsets.push(offset);
  }
  return offsets;
}

function splitPreElement(
  preEl: HTMLElement,
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  const codeEl = preEl.querySelector("code");
  const lines = (codeEl ?? preEl).textContent?.split("\n") ?? [];
  // Drop the trailing empty string that String.split() produces.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length < 2) return null;

  const lineEndOffsets = getLineEndOffsets(lines);

  // Splits at the boundary after the first `n` lines, preserving syntax
  // highlighting via Range.cloneContents() when a <code> child is present.
  const buildSplit = (n: number): [HTMLElement, HTMLElement] | null => {
    if (!codeEl) {
      const clone = (text: string) => {
        const el = preEl.cloneNode(false) as HTMLElement;
        el.textContent = text;
        return el;
      };
      return [clone(lines.slice(0, n).join("\n")), clone(lines.slice(n).join("\n"))];
    }
    const split = buildInlineSplitAt(codeEl, lineEndOffsets[n - 1], false);
    if (!split) return null;
    const first = preEl.cloneNode(false) as HTMLElement;
    first.appendChild(split[0]);
    const second = preEl.cloneNode(false) as HTMLElement;
    second.appendChild(split[1]);
    return [first, second];
  };

  let best: [HTMLElement, HTMLElement] | null = null;
  let fitCount = 0;
  for (let i = 1; i <= lines.length; i++) {
    const candidate = buildSplit(i);
    if (!candidate || !fits(candidate[0])) break;
    best = candidate;
    fitCount = i;
  }

  if (fitCount <= 0) {
    if (!forceSplit) return null;
    best = buildSplit(1);
    fitCount = 1;
  }
  if (fitCount >= lines.length || !best) return null;

  return best;
}

// Element splitter dispatcher

function isInlineSplitCandidate(el: HTMLElement): boolean {
  if (!INLINE_SPLIT_TAGS.has(el.tagName)) return false;
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((child as HTMLElement).tagName))
      return false;
  }
  return true;
}

function splitElement(
  el: HTMLElement,
  fits: (node: HTMLElement) => boolean,
  forceSplit: boolean,
): [HTMLElement, HTMLElement] | null {
  if (UNSPLITTABLE_TAGS.has(el.tagName)) return null;
  if (el.classList.contains(KEEP_CLASS)) return null;
  if (el.tagName === "PRE")   return splitPreElement(el, fits, forceSplit);
  if (el.tagName === "TABLE") return splitTableElement(el as HTMLTableElement, fits, forceSplit);
  if (el.tagName === "UL" || el.tagName === "OL") return splitListElement(el, fits, forceSplit);
  if (isInlineSplitCandidate(el)) return splitInlineElement(el, fits, forceSplit);
  return null;
}

// Main pagination loop

export interface PaginationResult {
  pages: HTMLElement[][];
  /**
   * True when a page was emitted holding content that does not fit it.
   *
   * That content is not moved to the next page, the export page is a
   * fixed-height box with `overflow: hidden`, which CSS fragmentation treats as
   * monolithic (no break points inside), so the overflow is clipped and lost.
   * Nothing downstream can detect this: `printToPDF` returns bytes only, with no
   * clipping report. So this flag is the only warning available, and callers
   * should surface it rather than shipping a silently lossy PDF.
   */
  overflowed: boolean;
}

/** Options for the page-flow rules added by MD2PDF. */
export interface PaginateOptions {
  /** Keep headings and `.md2pdf-keep-next` blocks on the same page as the block after them. */
  keepWithNext?: boolean;
  /** Room in px that a splittable block needs beside a kept heading (about two lines). */
  minFollowPx?: number;
  /** Language for hyphenation, set on the sandbox so measured lines break like
   *  the printed ones. Read by the sandbox builders only. */
  lang?: string;
}

function isKeepWithNext(el: HTMLElement): boolean {
  return /^H[1-6]$/.test(el.tagName) || el.classList.contains(KEEP_NEXT_CLASS);
}

/** True when splitElement() has a splitter for this element. */
function canSplit(el: HTMLElement): boolean {
  if (UNSPLITTABLE_TAGS.has(el.tagName) || el.classList.contains(KEEP_CLASS)) return false;
  return el.tagName === "PRE" || el.tagName === "TABLE" || el.tagName === "UL" ||
    el.tagName === "OL" || isInlineSplitCandidate(el);
}

/** Decides whether a keep-with-next element at children[idx] may close the
 *  current page. A run of keep-with-next elements (H2 directly followed by H3)
 *  is judged as one unit together with the first ordinary block after it:
 *  that block must fit whole, or, when it can be split or will not fit on any
 *  page anyway, at least `minFollowPx` of it must. */
function followerFits(
  children: HTMLElement[],
  idx: number,
  currentPage: HTMLElement[],
  measure: (nodes: HTMLElement[]) => number,
  limit: number,
  minFollowPx: number,
): boolean {
  const chain = [children[idx]];
  let j = idx + 1;
  while (j < children.length && isKeepWithNext(children[j]) && chain.length < 4) {
    chain.push(children[j]);
    j++;
  }
  const base = [...currentPage, ...chain];
  const follower = children[j];
  if (!follower) return measure(base) <= limit;
  if (measure([...base, follower]) <= limit) return true;
  // A whole block that fits on a fresh page: move the heading over with it.
  if (!canSplit(follower) && measure([...chain, follower]) <= limit) return false;
  return measure(base) + minFollowPx <= limit;
}

/** The page-filling loop of paginateEl, with measurement passed in so it can
 *  be driven by a stand-in in tests. `inner` holds the blocks to distribute
 *  (it is modified: split remainders and dissolved figures replace their
 *  originals), `measure` returns the stacked height of a list of blocks. */
export function paginateChildren(
  inner: HTMLElement,
  measure: (nodes: HTMLElement[]) => number,
  contentHeightPx: number,
  opts: PaginateOptions = {},
): PaginationResult {
  const limit = contentHeightPx - HEIGHT_EPS;
  const pages: HTMLElement[][] = [];
  let overflowed = false;
  let currentPage: HTMLElement[] = [];
  const children = Array.from(inner.children) as HTMLElement[];
  let idx = 0;

  while (idx < children.length) {
    const child = children[idx];
    const fits = (node: HTMLElement) => measure([...currentPage, node]) <= limit;

    if (fits(child)) {
      // A heading (or caption) must not be the last thing on a page.
      if (
        opts.keepWithNext && currentPage.length > 0 && isKeepWithNext(child) &&
        !followerFits(children, idx, currentPage, measure, limit, opts.minFollowPx ?? 0)
      ) {
        pages.push(currentPage);
        currentPage = [];
        continue;
      }
      currentPage.push(child.cloneNode(true) as HTMLElement);
      idx++;
      continue;
    }

    // Element doesn't fit. Try to split it across the page boundary.
    const forceSplit = currentPage.length === 0;
    const split = splitElement(child, fits, forceSplit);
    if (split) {
      // Measure before committing: `fits` spreads currentPage, so testing after
      // the push would measure split[0] against itself. A splitter that had to
      // force progress can hand back a first fragment that still doesn't fit.
      const firstFits = fits(split[0]);
      currentPage.push(split[0]);
      if (!firstFits) overflowed = true;
      pages.push(currentPage);
      currentPage = [];
      // Replace current child with the remainder for re-processing. The swap is
      // made in the sandbox too, not just in the array: the table splitter reads
      // real column widths off the node it is given, and a detached node has no
      // layout to read them from, which silently disables the multi-cell path
      // on every page after the first.
      const remainder = split[1];
      if (remainder.textContent?.trim() || remainder.children.length > 0) {
        children[idx] = remainder;
        inner.replaceChild(remainder, child);
      } else {
        idx++;
      }
      continue;
    }

    // Can't split. If there's content on this page, flush it and retry the
    // same element on a fresh full-height page.
    if (currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [];
      continue;
    }

    // Alone on an empty page and still too tall. A figure group gives up being
    // a group: its parts (caption, image, note) flow on their own.
    if (child.classList.contains(FIGURE_CLASS) && child.children.length > 1) {
      const parts = Array.from(child.children) as HTMLElement[];
      for (const part of parts) inner.insertBefore(part, child);
      inner.removeChild(child);
      children.splice(idx, 1, ...parts);
      continue;
    }
    // A block that was only kept whole by request falls back to normal splitting.
    if (child.classList.contains(KEEP_CLASS)) {
      child.classList.remove(KEEP_CLASS);
      continue;
    }

    // Truly unsplittable (e.g. a giant image, or a word wider than the page).
    // Force it onto its own page and advance so we never stall, its overflow
    // will be clipped, so report it.
    overflowed = true;
    currentPage.push(child.cloneNode(true) as HTMLElement);
    pages.push(currentPage);
    currentPage = [];
    idx++;
  }

  if (currentPage.length > 0) pages.push(currentPage);
  return { pages: pages.length > 0 ? pages : [[]], overflowed };
}

/** Distributes a rendered section's block children into page-height buckets,
 *  splitting oversized elements by natural unit (line, row, list item, word,
 *  or character) when they don't fit whole. Returns one HTMLElement[] per page,
 *  plus whether any page was known to overflow. */
export function paginateEl(
  sourceEl: HTMLElement,
  contentWidthPx: number,
  contentHeightPx: number,
  docCSS: string,
  opts: PaginateOptions = {},
): PaginationResult {
  // Hidden shadow-root sandbox: scoped CSS prevents host-document pollution.
  const sandboxHost = createDiv();
  sandboxHost.setCssStyles({
    position: "fixed", top: "0", left: "-99999px",
    width: `${contentWidthPx}px`,
    visibility: "hidden", pointerEvents: "none", zIndex: "-1",
  });
  if (opts.lang) sandboxHost.setAttribute("lang", opts.lang);

  const sandboxShadow = sandboxHost.attachShadow({ mode: "open" });

  const sandboxSheet = new (activeWindow as unknown as typeof window).CSSStyleSheet();
  sandboxSheet.replaceSync(docCSS);
  sandboxShadow.adoptedStyleSheets = [sandboxSheet];

  const inner = createDiv();
  inner.className = "md2pdf-doc";
  for (const child of Array.from(sourceEl.children)) {
    inner.appendChild(child.cloneNode(true));
  }
  sandboxShadow.appendChild(inner);

  // Measurement div: same width, always empty before each measurement.
  const measureEl = createDiv();
  measureEl.className = "md2pdf-doc";
  measureEl.setCssStyles({ position: "absolute", top: "0", left: "0", width: `${contentWidthPx}px`, visibility: "hidden" });
  sandboxShadow.appendChild(measureEl);

  activeDocument.body.appendChild(sandboxHost);

  try {
    return paginateChildren(inner, (nodes) => measureNodesHeight(nodes, measureEl), contentHeightPx, opts);
  } finally {
    activeDocument.body.removeChild(sandboxHost);
  }
}

/** Puts `columns` consecutive column-sized buckets side by side on one page.
 *  Each resulting page holds a single `.md2pdf-cols` grid whose cells are the
 *  buckets in reading order, so the column pages count as one page. */
export function assembleColumnPages(
  buckets: HTMLElement[][],
  columns: number,
  gapPx: number,
  contentHeightPx: number,
  rule: boolean,
): HTMLElement[][] {
  if (columns <= 1) return buckets;
  const doc = activeDocument;
  const pages: HTMLElement[][] = [];
  for (let i = 0; i < buckets.length; i += columns) {
    const grid = doc.createElement("div");
    grid.className = rule ? "md2pdf-cols md2pdf-cols-rule" : "md2pdf-cols";
    grid.setCssStyles({
      display: "grid",
      gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
      columnGap: `${gapPx}px`,
      height: `${Math.max(1, contentHeightPx - HEIGHT_EPS)}px`,
    });
    grid.style.setProperty("--md2pdf-col-gap", `${gapPx}px`);
    for (let c = 0; c < columns; c++) {
      const col = doc.createElement("div");
      col.className = "md2pdf-col";
      for (const node of buckets[i + c] ?? []) col.appendChild(node);
      grid.appendChild(col);
    }
    pages.push([grid]);
  }
  return pages;
}

/** Marks a block laid out across the whole measure, above or below the columns. */
export const BAND_CLASS = "md2pdf-band";

/** One row of a banded page: a block that spans the measure, or a strip of
 *  column buckets standing side by side. */
export type BandedRow =
  | { kind: "band"; node: HTMLElement; height: number }
  | { kind: "columns"; buckets: HTMLElement[][]; height: number };

export interface BandedOptions extends PaginateOptions {
  /** Columns the running text is set in. */
  columns: number;
  /** Height of one page's content area, px. */
  contentHeightPx: number;
  /** Space kept under a band, px. */
  bandGapPx?: number;
  /** Shortest strip of columns still worth starting at the foot of a page, px. */
  minStripPx?: number;
  /** True for a block that takes the whole measure. */
  isBand(el: HTMLElement): boolean;
}

export interface BandedResult {
  pages: BandedRow[][];
  overflowed: boolean;
}

/**
 * Lays a section out in columns that a full-width block may interrupt: the text
 * fills the columns down to the block, the block spans the measure, and the
 * text picks the columns up again underneath it. A wide table or a wide figure
 * is readable that way without a page of its own.
 *
 * The run between two bands is paginated against the height still free on the
 * page. Its first `columns` buckets are the strip that goes there; anything
 * after them starts a fresh page, because the columns are full. A band that no
 * longer fits moves to the next page whole, and one taller than a page is
 * reported as overflow, the same way a single oversized block is.
 *
 * Heights come from the caller: `measureColumn` measures at the width of one
 * column, `measureFull` at the width of the whole measure.
 */
export function paginateBanded(
  inner: HTMLElement,
  measureColumn: (nodes: HTMLElement[]) => number,
  measureFull: (nodes: HTMLElement[]) => number,
  opts: BandedOptions,
): BandedResult {
  const pageH = opts.contentHeightPx;
  const columns = Math.max(1, Math.round(opts.columns));
  const bandGap = opts.bandGapPx ?? 0;
  const minStrip = opts.minStripPx ?? Math.round(pageH * 0.12);

  const pages: BandedRow[][] = [];
  let page: BandedRow[] = [];
  let free = pageH;
  let overflowed = false;

  const flush = () => {
    if (page.length) { pages.push(page); page = []; }
    free = pageH;
  };

  // Band blocks on their own, everything else gathered into runs between them.
  type Item = { band: true; node: HTMLElement } | { band: false; nodes: HTMLElement[] };
  const items: Item[] = [];
  for (const child of Array.from(inner.children) as HTMLElement[]) {
    if (opts.isBand(child)) { items.push({ band: true, node: child }); continue; }
    const last = items[items.length - 1];
    if (last && !last.band) last.nodes.push(child);
    else items.push({ band: false, nodes: [child] });
  }

  for (const item of items) {
    if (item.band) {
      const height = measureFull([item.node]);
      if (height > free - HEIGHT_EPS && page.length) flush();
      if (height > pageH - HEIGHT_EPS) overflowed = true;
      page.push({ kind: "band", node: item.node, height });
      free -= height + bandGap;
      if (free <= minStrip) flush();
      continue;
    }

    let nodes = item.nodes;
    while (nodes.length) {
      if (free <= minStrip) flush();
      const wrap = inner.ownerDocument.createElement("div");
      for (const node of nodes) wrap.appendChild(node);

      const copies = nodes.map((node) => node.cloneNode(true) as HTMLElement);
      const run = paginateChildren(wrap, measureColumn, free, opts);
      if (run.overflowed) overflowed = true;
      let strip = run.pages.slice(0, columns);
      const rest = run.pages.slice(columns).flat();
      // The columns are full when something is left over, so the strip takes
      // the rest of the page. A run that ends here is evened out instead, so
      // the band under it keeps the room the text does not need.
      if (!rest.length) {
        const balanced = balanceRun(copies, measureColumn, columns, free, opts);
        if (balanced) strip = balanced;
      }
      const height = rest.length ? free : Math.max(0, ...strip.map((bucket) => measureColumn(bucket)));

      page.push({ kind: "columns", buckets: strip, height });
      free -= height + bandGap;
      nodes = rest;
      if (nodes.length) flush();
    }
  }

  flush();
  return { pages, overflowed };
}

/**
 * Evens out a run that fits beside a band: filled column by column, the first
 * column runs to the foot of the page while the last one stays half empty, and
 * the band below it is pushed to the next page although the text needs only
 * part of the room. Balanced, every column ends at the same height and the band
 * follows right underneath, which is what a multi-column page looks like in
 * print.
 *
 * Found by trying heights upward from the even share of the total: the first
 * height that still holds the run in `columns` buckets wins. Each try works on
 * copies, because paginating splits blocks. Null when no height short of the
 * room left does it, and the caller keeps the unbalanced layout.
 */
export function balanceRun(
  nodes: HTMLElement[],
  measureColumn: (nodes: HTMLElement[]) => number,
  columns: number,
  maxHeightPx: number,
  opts: PaginateOptions = {},
  steps = 8,
): HTMLElement[][] | null {
  if (columns <= 1 || !nodes.length) return null;
  const even = Math.ceil(measureColumn(nodes) / columns);
  let last = 0;
  for (let step = 0; step <= steps; step++) {
    const height = Math.min(maxHeightPx, Math.ceil(even * (1 + 0.06 * step)));
    if (height <= last) continue;
    last = height;
    const wrap = nodes[0].ownerDocument.createElement("div");
    for (const node of nodes) wrap.appendChild(node.cloneNode(true));
    const probe = paginateChildren(wrap, measureColumn, height, opts);
    if (!probe.overflowed && probe.pages.length <= columns) return probe.pages;
    if (height >= maxHeightPx) break;
  }
  return null;
}

/** Turns banded pages into nodes: a band goes in as it is, a strip becomes the
 *  same column grid `assembleColumnPages` builds, at the height it was given.
 *  Every row but the last carries `bandGapPx` under it, the room the layout
 *  already counted, so the text and the figure beside it are not flush. */
export function buildBandedPages(
  pages: BandedRow[][],
  columns: number,
  gapPx: number,
  rule: boolean,
  bandGapPx = 0,
): HTMLElement[][] {
  const doc = activeDocument;
  return pages.map((rows) =>
    rows.map((row, i) => {
      const below = i < rows.length - 1 ? `${bandGapPx}px` : "0";
      if (row.kind === "band") {
        row.node.classList.add(BAND_CLASS);
        row.node.style.marginBottom = below;
        return row.node;
      }
      const grid = doc.createElement("div");
      grid.className = rule ? "md2pdf-cols md2pdf-cols-rule" : "md2pdf-cols";
      grid.setCssStyles({
        display: "grid",
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        columnGap: `${gapPx}px`,
        height: `${Math.max(1, row.height)}px`,
      });
      grid.style.setProperty("--md2pdf-col-gap", `${gapPx}px`);
      grid.style.marginBottom = below;
      for (let c = 0; c < columns; c++) {
        const col = doc.createElement("div");
        col.className = "md2pdf-col";
        for (const node of row.buckets[c] ?? []) col.appendChild(node);
        grid.appendChild(col);
      }
      return grid;
    }),
  );
}

/** {@link paginateBanded} against the real layout: measures in a hidden
 *  sandbox, once at column width and once at the full measure. */
export function paginateElBanded(
  sourceEl: HTMLElement,
  columnWidthPx: number,
  contentWidthPx: number,
  contentHeightPx: number,
  docCSS: string,
  opts: Omit<BandedOptions, "contentHeightPx">,
): BandedResult {
  const sandboxHost = createDiv();
  sandboxHost.setCssStyles({
    position: "fixed", top: "0", left: "-99999px",
    width: `${contentWidthPx}px`,
    visibility: "hidden", pointerEvents: "none", zIndex: "-1",
  });
  if (opts.lang) sandboxHost.setAttribute("lang", opts.lang);
  const sandboxShadow = sandboxHost.attachShadow({ mode: "open" });
  const sandboxSheet = new (activeWindow as unknown as typeof window).CSSStyleSheet();
  sandboxSheet.replaceSync(docCSS);
  sandboxShadow.adoptedStyleSheets = [sandboxSheet];

  const inner = createDiv();
  inner.className = "md2pdf-doc";
  for (const child of Array.from(sourceEl.children)) inner.appendChild(child.cloneNode(true));
  sandboxShadow.appendChild(inner);

  const measureAt = (width: number): HTMLElement => {
    const el = createDiv();
    el.className = "md2pdf-doc";
    el.setCssStyles({ position: "absolute", top: "0", left: "0", width: `${width}px`, visibility: "hidden" });
    sandboxShadow.appendChild(el);
    return el;
  };
  const colEl = measureAt(columnWidthPx);
  const fullEl = measureAt(contentWidthPx);

  activeDocument.body.appendChild(sandboxHost);
  try {
    return paginateBanded(
      inner,
      (nodes) => measureNodesHeight(nodes, colEl),
      (nodes) => measureNodesHeight(nodes, fullEl),
      { ...opts, contentHeightPx },
    );
  } finally {
    activeDocument.body.removeChild(sandboxHost);
  }
}

// Page layout builder

/** Resolves a page-number format template by substituting the {{current}},
 *  {{total}}, and {{title}} placeholders. Falls back to the default
 *  "current / total" template when the format is empty. {{title}} is
 *  substituted last so literal "{{current}}"/"{{total}}" text inside the
 *  note title itself isn't mistaken for a placeholder. */
function resolvePageNumberFormat(format: string, current: number, total: number, title: string): string {
  const template = format && format.trim() ? format : "{{current}} / {{total}}";
  return template
    .replace(/\{\{\s*current\s*\}\}/g, String(current))
    .replace(/\{\{\s*total\s*\}\}/g, String(total))
    .replace(/\{\{\s*title\s*\}\}/g, title);
}

/** Which pages take part in the page count. Cover pages count only when
 *  the setting says so; with the footer hidden on page 1 that page is left
 *  out too (the upstream rule: numbering then starts on page 2). */
export function countedPages(kinds: PageKind[], s: Pick<PDFExportSettings, "showFooterOnFirstPage" | "coverCountsAsPage">): boolean[] {
  return kinds.map((kind, i) => {
    if (kind === "cover") return s.coverCountsAsPage;
    if (i === 0 && !s.showFooterOnFirstPage) return false;
    return true;
  });
}

/** Converts paginated page-node arrays into fully-resolved PageLayout objects,
 *  computing header/footer text and page number strings for each page.
 *  noteTitle backs the {{title}} placeholder in pageNumberFormat. `pageKinds`
 *  marks cover pages, which show no header, footer or number. */
export function buildPageLayouts(
  allPages: HTMLElement[][],
  s: PDFExportSettings,
  noteTitle: string,
  pageGeometries?: PageGeometry[],
  pageKinds?: PageKind[],
): PageLayout[] {
  const totalPages = allPages.length;
  const kinds: PageKind[] = allPages.map((_, i) => pageKinds?.[i] ?? "content");
  const counted = countedPages(kinds, s);
  const countedTotal = counted.filter(Boolean).length;
  const displayTotal = s.pageNumberStart + countedTotal - 1;
  let seen = 0;

  return allPages.map((pageNodes, i) => {
    const pageNum = i + 1;
    const kind = kinds[i];
    const isCover = kind === "cover";
    if (counted[i]) seen++;
    const displayNumber = counted[i] ? s.pageNumberStart + seen - 1 : null;

    const pageShowsHeader = !isCover && (s.showHeaderOnFirstPage || i > 0);
    const pageShowsFooter = !isCover && (s.showFooterOnFirstPage || i > 0);
    const numStr = displayNumber === null ? "" : resolvePageNumberFormat(s.pageNumberFormat, displayNumber, displayTotal, noteTitle);

    let footerLeft = "", footerRight = "", footerCenter = "";
    let headerLeft = "", headerCenter = "", headerRight = "";

    if (pageShowsFooter) {
      if (s.footerText) {
        if      (s.footerTextAlignment === "center") footerCenter = s.footerText;
        else if (s.footerTextAlignment === "left")   footerLeft   = s.footerText;
        else                                          footerRight  = s.footerText;
      }
      // Place page number in its own zone; merge with a separator when both land in the same slot.
      if (s.showPageNumbers && numStr) {
        const join = (existing: string) => existing ? existing + " · " + numStr : numStr;
        if      (s.pageNumberPosition === "center") footerCenter = join(footerCenter);
        else if (s.pageNumberPosition === "left")   footerLeft   = join(footerLeft);
        else                                         footerRight  = join(footerRight);
      }
    }

    if (pageShowsHeader) {
      if (s.headerText) {
        if (s.headerAlignment === "center") {
          headerCenter = s.headerText;
        } else if (s.headerAlignment === "left") {
          headerLeft = s.headerText;
        } else {
          headerRight = s.headerText;
        }
      }
    }

    // Compute once here so both preview and export paths can read directly from
    // the layout object instead of re-deriving the same boolean expressions.
    const hasHeader = s.showHeader && pageShowsHeader && !!(headerLeft || headerCenter || headerRight || s.showHeaderBorder);
    const hasFooter = s.showFooter && pageShowsFooter && !!(footerLeft || footerRight || footerCenter || s.showFooterBorder);

    const geom = pageGeometries?.[i];
    return {
      pageNodes, pageNum, totalPages, pageShowsHeader, pageShowsFooter,
      hasHeader, hasFooter, headerLeft, headerCenter, headerRight,
      footerLeft, footerRight, footerCenter,
      orientation: geom?.orientation,
      pw: geom?.pw,
      ph: geom?.ph,
      contentW: geom?.contentW,
      contentH: geom?.contentH,
      contentTop: geom?.contentTop,
      kind,
      displayNumber,
    };
  });
}

// PDF outline (bookmarks)
// Electron's printToPDF does not generate bookmarks, we post-process the raw
// PDF bytes with pdf-lib to inject a hierarchical outline derived from the
// heading elements already present in the paginated layout.

/**
 * Walks every page's node list and collects heading elements in document order.
 * Headings can sit at the top level of pageNodes (the common case) or be nested
 * inside a container fragment produced by the page-splitter.
 */
export function extractOutlineEntries(layouts: PageLayout[]): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  for (const layout of layouts) {
    if (layout.kind === "cover") continue;
    for (const node of layout.pageNodes) {
      const topLevel: HTMLElement[] = /^H[1-6]$/.test(node.tagName) ? [node] : [];
      const nested = Array.from(node.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"));
      for (const el of [...topLevel, ...nested]) {
        const level = parseInt(el.tagName[1], 10);
        const title = (el.textContent ?? "").trim();
        if (title) entries.push({ title, level, page: layout.pageNum });
      }
    }
  }
  return entries;
}

/**
 * Post-processes a PDF buffer produced by `printToPDF` and injects a
 * hierarchical bookmark outline built from the supplied entries.
 *
 * Heading nesting (H1 → H2 → H3 …) is preserved. Each item links to its page
 * via an XYZ destination that inherits the reader's current zoom. Sub-trees are
 * collapsed by default (negative /Count per PDF spec). PageMode is set to
 * UseOutlines so readers open the bookmarks panel on load.
 */
export async function injectPDFOutline(pdfBuffer: Uint8Array, entries: OutlineEntry[]): Promise<Uint8Array> {
  if (!entries.length) return pdfBuffer;

  const pdfDoc = await PDFDocument.load(pdfBuffer);
  const pages  = pdfDoc.getPages();
  const ctx    = pdfDoc.context;
  const n      = entries.length;

  // Compute tree relationships
  // parentIdx[i] = index of the nearest ancestor entry with a lower heading
  // level, or -1 when the entry sits at the root of the outline.
  const parentIdx  = new Array<number>(n).fill(-1);
  for (let i = 1; i < n; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (entries[j].level < entries[i].level) { parentIdx[i] = j; break; }
    }
  }

  // Sibling linkage (prev / next among entries that share the same parent).
  const prevSib    = new Array<number>(n).fill(-1);
  const nextSib    = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    for (let j = i - 1; j >= 0; j--) {
      if (parentIdx[j] === parentIdx[i]) { prevSib[i] = j; break; }
    }
    for (let j = i + 1; j < n; j++) {
      if (parentIdx[j] === parentIdx[i]) { nextSib[i] = j; break; }
    }
  }

  // First / last direct child of each entry, and direct child count.
  // directChildCount is computed here in O(n) so the item-building loop
  // below doesn't need an inner scan (which would be O(n²) overall).
  const firstChild       = new Array<number>(n).fill(-1);
  const lastChild        = new Array<number>(n).fill(-1);
  const directChildCount = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const p = parentIdx[i];
    if (p >= 0) {
      if (firstChild[p] < 0) firstChild[p] = i;
      lastChild[p] = i;
      directChildCount[p]++;
    }
  }

  // Allocate PDF indirect references
  const outlineRef = ctx.nextRef();
  const itemRefs   = entries.map(() => ctx.nextRef());

  // Build each outline item object
  for (let i = 0; i < n; i++) {
    const pageIdx = Math.min(entries[i].page - 1, pages.length - 1);

    // XYZ destination: navigate to this page, null left/top inherits scroll, 0 zoom inherits zoom.
    const dest = PDFArray.withContext(ctx);
    dest.push(pages[pageIdx].ref);
    dest.push(PDFName.of("XYZ"));
    dest.push(PDFNull);
    dest.push(PDFNull);
    dest.push(PDFNumber.of(0));

    const itemDict = PDFDict.withContext(ctx);
    itemDict.set(PDFName.of("Title"),  PDFHexString.fromText(entries[i].title)); // UTF-16 → full Unicode
    itemDict.set(PDFName.of("Parent"), parentIdx[i] >= 0 ? itemRefs[parentIdx[i]] : outlineRef);
    itemDict.set(PDFName.of("Dest"),   dest);
    if (prevSib[i]    >= 0) itemDict.set(PDFName.of("Prev"),  itemRefs[prevSib[i]]);
    if (nextSib[i]    >= 0) itemDict.set(PDFName.of("Next"),  itemRefs[nextSib[i]]);
    if (firstChild[i] >= 0) {
      itemDict.set(PDFName.of("First"), itemRefs[firstChild[i]]);
      itemDict.set(PDFName.of("Last"),  itemRefs[lastChild[i]]);
      // Negative /Count = subtree is collapsed by default in the PDF reader.
      itemDict.set(PDFName.of("Count"), PDFNumber.of(-directChildCount[i]));
    }
    ctx.assign(itemRefs[i], itemDict);
  }

  // Build the outline root dictionary
  let rootFirst = -1, rootLast = -1, rootCount = 0;
  for (let i = 0; i < n; i++) {
    if (parentIdx[i] < 0) {
      if (rootFirst < 0) rootFirst = i;
      rootLast = i;
      rootCount++;
    }
  }
  // Safety: if every entry has a parent (e.g. the document starts with H2 and
  // never has an H1), there are no root-level items. Injecting an empty or
  // half-wired outline dict would produce a malformed PDF, bail out instead.
  if (rootFirst < 0) return pdfBuffer;

  const rootDict = PDFDict.withContext(ctx);
  rootDict.set(PDFName.of("Type"),  PDFName.of("Outlines"));
  rootDict.set(PDFName.of("First"), itemRefs[rootFirst]);
  rootDict.set(PDFName.of("Last"),  itemRefs[rootLast]);
  rootDict.set(PDFName.of("Count"), PDFNumber.of(rootCount));
  ctx.assign(outlineRef, rootDict);

  // Wire into the document catalog
  pdfDoc.catalog.set(PDFName.of("Outlines"), outlineRef);
  pdfDoc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));

  return await pdfDoc.save();
}
