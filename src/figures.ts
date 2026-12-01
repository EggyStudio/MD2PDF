// Figure blocks (MD2PDF).
//
// Marks the top-level blocks of a rendered section so the paginator keeps a
// figure in one piece: the caption above an image ("Abbildung 3" plus its
// italic title), the image itself and the note below it ("Anmerkung. …") are
// wrapped into one `.md2pdf-figure` block that moves to the next page as a
// whole. A paragraph that holds an image is never split by text, and a caption
// that stands above something else (a table) is kept with what follows.
//
// Works on the DOM only; the class names are read by paginator.ts.

import { FIGURE_CLASS, KEEP_CLASS, KEEP_NEXT_CLASS } from "./paginator";

export interface FigureOptions {
  /** Matches the start of a caption paragraph's text, e.g. "Abbildung 3". */
  captionPattern: RegExp | null;
  /** Matches the start of a note paragraph's text, e.g. "Anmerkung." */
  notePattern: RegExp | null;
}

const MEDIA_SELECTOR = "img, svg, video, canvas, .internal-embed, .image-embed, .media-embed";
const INLINE_EMPHASIS = new Set(["EM", "STRONG", "I", "B", "BR", "SPAN", "MARK"]);
/** Longest paragraph that still counts as an italic/bold caption line. */
const MAX_CAPTION_CHARS = 250;

/** Builds a case-insensitive RegExp from a settings string; null when empty or invalid. */
export function compilePattern(source: string): RegExp | null {
  if (!source || !source.trim()) return null;
  try {
    return new RegExp(source, "i");
  } catch {
    return null;
  }
}

function text(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A paragraph or plain container whose content is an image, diagram or
 *  embed. A paragraph may carry text beside the image (caption written in the
 *  same paragraph); a div must be media only, so callouts stay out. */
export function isMediaBlock(el: Element): boolean {
  if (el.tagName !== "P" && el.tagName !== "DIV") return false;
  if (el.classList.contains("callout")) return false;
  if (!el.querySelector(MEDIA_SELECTOR) && !el.matches(".internal-embed, .mermaid")) return false;
  if (el.tagName === "P") return true;
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll(MEDIA_SELECTOR).forEach((m) => m.remove());
  return text(clone).length === 0;
}

/** True for a short paragraph whose visible text is entirely bold/italic,
 *  like the APA title line `*Prinzip des Gießens*`. */
export function isEmphasisOnly(el: Element): boolean {
  if (el.tagName !== "P") return false;
  const t = text(el);
  if (!t || t.length > MAX_CAPTION_CHARS) return false;
  let emphasised = false;
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.textContent ?? "").trim()) return false;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const child = node as Element;
      if (!INLINE_EMPHASIS.has(child.tagName)) return false;
      if (child.tagName === "SPAN" && !child.querySelector("em, strong, i, b")) {
        if (text(child)) return false;
      }
      if (text(child)) emphasised = true;
    }
  }
  return emphasised;
}

function matches(el: Element, pattern: RegExp | null): boolean {
  return el.tagName === "P" && !!pattern && pattern.test(text(el));
}

function isCaption(el: Element, o: FigureOptions): boolean {
  return matches(el, o.captionPattern) || isEmphasisOnly(el);
}

/** Groups figures among the direct children of `root` (one rendered section)
 *  and marks blocks for the paginator. Returns the number of figure groups. */
export function groupFigures(root: HTMLElement, o: FigureOptions): number {
  const doc = root.ownerDocument;
  const children = Array.from(root.children) as HTMLElement[];
  const used = new Set<Element>();
  let groups = 0;

  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    if (used.has(el)) continue;

    if (isMediaBlock(el)) {
      el.classList.add(KEEP_CLASS);
      // Caption above: one line ("Abbildung 3" or the italic title), or the
      // APA pair of a numbered label paragraph followed by the title paragraph.
      let start = i;
      const prev = children[i - 1];
      if (prev && !used.has(prev) && isCaption(prev, o)) {
        start = i - 1;
        const prev2 = children[i - 2];
        if (prev2 && !used.has(prev2) && matches(prev2, o.captionPattern) && !matches(prev, o.captionPattern)) {
          start = i - 2;
        }
      }
      // Note below.
      let end = i;
      const next = children[i + 1];
      if (next && matches(next, o.notePattern)) end = i + 1;

      if (end > start) {
        const wrap = doc.createElement("div");
        wrap.className = `${FIGURE_CLASS} ${KEEP_CLASS}`;
        root.insertBefore(wrap, children[start]);
        for (let k = start; k <= end; k++) {
          wrap.appendChild(children[k]);
          used.add(children[k]);
        }
        groups++;
      }
      used.add(el);
      i = end;
      continue;
    }

    // A caption above something that is not an image (usually a table): it may
    // not end a page on its own.
    if (matches(el, o.captionPattern)) {
      el.classList.add(KEEP_NEXT_CLASS);
      const next = children[i + 1];
      if (next && isEmphasisOnly(next) && !isMediaBlock(children[i + 2] ?? el)) {
        next.classList.add(KEEP_NEXT_CLASS);
      }
    }
  }
  return groups;
}
