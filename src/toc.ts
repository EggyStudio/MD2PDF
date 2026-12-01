// Table of contents and heading numbering (MD2PDF).
//
// Ported in spirit from the MarkdownToPDF tool: a table of contents with
// dotted leaders and real page numbers, placed with a ```table-of-contents
// block or a `[TOC]` line, or automatically at the start. Heading numbers come
// from numbering.ts.
//
// Page numbers are a two-step affair. The TOC is built before pagination with
// a fixed-width placeholder per entry, so its height (and with it every page
// break after it) is already final; once the pages exist, fillTocPageNumbers()
// writes the real numbers into the placeholders.

import type { HeadingCache } from "obsidian";
import type { PageLayout } from "./paginator";

/** Text the marker line is swapped for before rendering; found again afterwards. */
export const TOC_PLACEHOLDER = "MD2PDFTOCPLACEHOLDER";
/** Marker lines: `[TOC]`, `[[TOC]]`, `[[_TOC_]]`, `{{toc}}`, `%% toc %%`. */
const TOC_MARKER_RE = /^[ \t]*(?:\[toc\]|\[\[_?toc_?\]\]|\{\{\s*toc\s*\}\}|%%\s*toc\s*%%)[ \t]*$/i;
const PAGE_PLACEHOLDER = "000";

export interface TocOptions {
  title: string;
  minLevel: number;
  maxLevel: number;
  leaders: "dotted" | "solid" | "none";
}

export interface TocEntry {
  level: number;
  number: string;
  title: string;
  id: string;
}

/** Options written inside a ```table-of-contents block (Automatic Table Of
 *  Contents syntax). Only set keys override the settings. */
export interface TocBlockOptions {
  title?: string;
  minLevel?: number;
  maxLevel?: number;
  style?: string;
  include?: RegExp;
  exclude?: RegExp;
}

export interface TocPlacement {
  md: string;
  placed: boolean;
  /** True when MD2PDF put the TOC on a page of its own (automatic TOC). */
  ownSection: boolean;
  options: TocBlockOptions;
}

/** Code block languages that stand for a table of contents. */
const TOC_BLOCK_LANGS = new Set(["table-of-contents", "toc"]);

function toRegExp(source: string): RegExp | undefined {
  const m = source.match(/^\/(.+)\/([a-z]*)$/);
  try {
    return m ? new RegExp(m[1], m[2]) : new RegExp(source, "i");
  } catch {
    return undefined;
  }
}

/** Reads `key: value  # comment` lines from a TOC code block. */
export function parseTocBlockOptions(lines: string[]): TocBlockOptions {
  const o: TocBlockOptions = {};
  for (const raw of lines) {
    const m = raw.match(/^\s*([A-Za-z]+)\s*:\s*(.*?)\s*(?:\s#.*)?$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    // An empty `title:` means "no title" (as in Automatic Table Of Contents,
    // where notes then put their own heading above the block).
    if (key === "title") {
      o.title = value.replace(/^#+\s*/, "");
      continue;
    }
    if (!value) continue;
    const n = parseInt(value, 10);
    if (key === "minlevel" && n > 0) o.minLevel = n;
    else if (key === "maxlevel" && n > 0) o.maxLevel = n;
    else if (key === "style") o.style = value;
    else if (key === "include") o.include = toRegExp(value);
    else if (key === "exclude") o.exclude = toRegExp(value);
  }
  return o;
}

/** Finds the first TOC marker outside fenced code and swaps it for the
 *  placeholder. Markers: a ```table-of-contents code block (also used by the
 *  Automatic Table Of Contents plugin, options inside are honoured) or a line
 *  `[TOC]`, `[[_TOC_]]`, `{{toc}}`, `%% toc %%`. A marker stays where the note
 *  puts it, page breaks are up to the note (`///`). Without a marker and with
 *  `auto`, the TOC goes to the start, followed by a page break when `ownPage`. */
export function placeTocMarker(md: string, auto: boolean, ownPage: boolean): TocPlacement {
  const lines = md.split("\n");
  let inFence = false;
  let fenceMarker = "";
  const block = ["", TOC_PLACEHOLDER, ""];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([^`\s]*)/);
    if (fence) {
      if (!inFence) {
        if (TOC_BLOCK_LANGS.has(fence[2].toLowerCase())) {
          let close = i + 1;
          while (close < lines.length) {
            const f = lines[close].match(/^\s*(`{3,}|~{3,})\s*$/);
            if (f && f[1][0] === fence[1][0] && f[1].length >= fence[1].length) break;
            close++;
          }
          const options = parseTocBlockOptions(lines.slice(i + 1, close));
          lines.splice(i, close - i + 1, ...block);
          return { md: lines.join("\n"), placed: true, ownSection: false, options };
        }
        inFence = true;
        fenceMarker = fence[1];
        continue;
      }
      if (fence[1][0] === fenceMarker[0] && fence[1].length >= fenceMarker.length && !fence[2]) {
        inFence = false;
        continue;
      }
    }
    if (!inFence && TOC_MARKER_RE.test(line)) {
      lines.splice(i, 1, ...block);
      return { md: lines.join("\n"), placed: true, ownSection: false, options: {} };
    }
  }
  if (!auto) return { md, placed: false, ownSection: false, options: {} };
  const head = ownPage ? [TOC_PLACEHOLDER, "///", ""] : [TOC_PLACEHOLDER, ""];
  return { md: [...head, md].join("\n"), placed: true, ownSection: ownPage, options: {} };
}

/** Headings that belong to the document outline (not in callouts, quotes or the cover). */
export function headingsIn(roots: HTMLElement[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const root of roots) {
    root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6").forEach((h) => {
      if (h.closest(".callout, blockquote, .md2pdf-cover-page")) return;
      if (h.hasAttribute("data-md2pdf-skip")) return;
      out.push(h);
    });
  }
  return out;
}

/** Gives every heading an id that is unique across all sections (each
 *  section is rendered on its own, so their ids can collide). */
export function ensureUniqueHeadingIds(roots: HTMLElement[]): void {
  const seen = new Set<string>();
  let n = 0;
  for (const h of headingsIn(roots)) {
    let id = h.id || `md2pdf-h-${++n}`;
    if (seen.has(id)) {
      let k = 1;
      while (seen.has(`${id}-${k}`)) k++;
      id = `${id}-${k}`;
    }
    h.id = id;
    seen.add(id);
  }
}

/** Reads the TOC entries from the headings, in document order. */
export function collectTocEntries(
  roots: HTMLElement[],
  o: Pick<TocOptions, "minLevel" | "maxLevel"> & Pick<TocBlockOptions, "include" | "exclude">,
): TocEntry[] {
  const entries: TocEntry[] = [];
  for (const h of headingsIn(roots)) {
    const level = parseInt(h.tagName[1], 10);
    if (level < o.minLevel || level > o.maxLevel) continue;
    const numEl = h.querySelector(".md2pdf-heading-num");
    const number = numEl ? (numEl.textContent ?? "").trim() : "";
    const clone = h.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".md2pdf-heading-num, .heading-collapse-indicator").forEach((e) => e.remove());
    const title = (clone.textContent ?? "").replace(/\s+/g, " ").trim();
    if (o.include && !o.include.test(title)) continue;
    if (o.exclude && o.exclude.test(title)) continue;
    if (title && h.id) entries.push({ level, number, title, id: h.id });
  }
  return entries;
}

/** Builds the TOC as top-level blocks (a title heading and one flat list),
 *  so the paginator can split a long TOC at entry boundaries. */
export function buildTocNodes(doc: Document, entries: TocEntry[], o: TocOptions): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  if (o.title.trim()) {
    const title = doc.createElement("h2");
    title.className = "md2pdf-toc-title";
    title.setAttribute("data-md2pdf-skip", "");
    title.textContent = o.title.trim();
    nodes.push(title);
  }
  const list = doc.createElement("ul");
  list.className = `md2pdf-toc md2pdf-toc-${o.leaders}`;
  const base = entries.reduce((m, e) => Math.min(m, e.level), 6);
  for (const e of entries) {
    const depth = e.level - base;
    const li = doc.createElement("li");
    li.className = `md2pdf-toc-item md2pdf-toc-d${depth}`;
    li.style.setProperty("--md2pdf-toc-depth", String(depth));
    const a = doc.createElement("a");
    a.className = "md2pdf-toc-entry";
    a.setAttribute("href", `#${e.id}`);
    if (e.number) {
      const num = doc.createElement("span");
      num.className = "md2pdf-toc-num";
      num.textContent = e.number;
      a.appendChild(num);
    }
    const t = doc.createElement("span");
    t.className = "md2pdf-toc-text";
    t.textContent = e.title;
    a.appendChild(t);
    const leader = doc.createElement("span");
    leader.className = "md2pdf-toc-leader";
    a.appendChild(leader);
    const page = doc.createElement("span");
    page.className = "md2pdf-toc-page";
    page.setAttribute("data-md2pdf-target", e.id);
    page.textContent = PAGE_PLACEHOLDER;
    a.appendChild(page);
    li.appendChild(a);
    list.appendChild(li);
  }
  nodes.push(list);
  return nodes;
}

/** Replaces the placeholder paragraph with the TOC nodes. Returns the index
 *  of the section that held it, or -1 when there was none. */
export function insertToc(roots: HTMLElement[], nodes: HTMLElement[]): number {
  for (let i = 0; i < roots.length; i++) {
    for (const p of Array.from(roots[i].querySelectorAll("p"))) {
      if ((p.textContent ?? "").trim() !== TOC_PLACEHOLDER) continue;
      const parent = p.parentElement;
      if (!parent) continue;
      for (const n of nodes) parent.insertBefore(n, p);
      p.remove();
      return i;
    }
  }
  return -1;
}

/** Writes the final page numbers into the TOC once pagination is done. The
 *  number shown is the page's place in the page count (cover pages and other
 *  uncounted pages are skipped), matching what the footer prints. */
export function fillTocPageNumbers(layouts: PageLayout[]): void {
  const pageOf = new Map<string, number | null>();
  for (const layout of layouts) {
    for (const node of layout.pageNodes) {
      const withId = [node, ...Array.from(node.querySelectorAll<HTMLElement>("[id]"))];
      for (const el of withId) {
        if (el.id && !pageOf.has(el.id)) pageOf.set(el.id, layout.displayNumber ?? layout.pageNum);
      }
    }
  }
  for (const layout of layouts) {
    for (const node of layout.pageNodes) {
      node.querySelectorAll<HTMLElement>(".md2pdf-toc-page[data-md2pdf-target]").forEach((el) => {
        const page = pageOf.get(el.getAttribute("data-md2pdf-target") ?? "");
        el.textContent = page == null ? "" : String(page);
      });
    }
  }
}

// Live TOC inside Obsidian (rendered by live-toc.ts)

export interface LiveTocDefaults {
  title: string;
  minLevel: number;
  maxLevel: number;
}

/** Builds the Markdown for a live TOC. Exported for tests. */
export function liveTocMarkdown(
  headings: HeadingCache[],
  o: TocBlockOptions,
  d: LiveTocDefaults,
  numbers?: Map<number, string>,
): string {
  const min = o.minLevel ?? d.minLevel;
  const max = Math.max(min, o.maxLevel ?? d.maxLevel);
  const list = headings.filter((h) =>
    h.level >= min && h.level <= max &&
    (!o.include || o.include.test(h.heading)) &&
    (!o.exclude || !o.exclude.test(h.heading)),
  );
  const title = (o.title ?? d.title).trim();
  const out: string[] = [];
  if (title) out.push(/^#/.test(title) ? title : `## ${title}`, "");
  if (!list.length) return out.join("\n");

  const target = (t: string) => t.replace(/[[\]|#^]/g, " ").replace(/\s+/g, " ").trim();
  const label = (t: string) => t.replace(/\|/g, "-").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
  const shown = (h: HeadingCache) => {
    const n = h.position?.start ? numbers?.get(h.position.start.line) : undefined;
    return n ? `${n} ${h.heading}` : h.heading;
  };
  const link = (h: HeadingCache) => `[[#${target(h.heading)}|${label(shown(h))}]]`;

  if (o.style === "inlineFirstLevel") {
    const top = list.reduce((m, h) => Math.min(m, h.level), 6);
    out.push(list.filter((h) => h.level === top).map(link).join(" | "));
    return out.join("\n");
  }
  const base = list.reduce((m, h) => Math.min(m, h.level), 6);
  const bullet = o.style === "nestedOrderedList" ? "1." : "-";
  for (const h of list) out.push(`${"\t".repeat(h.level - base)}${bullet} ${link(h)}`);
  return out.join("\n");
}
