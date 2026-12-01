// Relative image widths (MD2PDF).
//
// Obsidian sizes an embed from a pixel count after the pipe (`![alt|340](…)`),
// which says how big the picture is but nothing about the layout it sits in.
// A percentage says the second thing: `|100%` is the full width of the text,
// `|50%` is half of it, and the same note then exports the same way whether it
// is set in one column or three.
//
// The share always refers to the text width of the page, never to the column,
// so a figure keeps its size relative to the page when the column count
// changes. Inside a section of `columns` columns, a share of the page is that
// share times `columns` of a column, capped at the full column.
//
// Works on the DOM only, after Obsidian has rendered the markdown: the suffix
// survives in the alt text, because Obsidian parses a number there and leaves
// anything else alone.

/** Marks an image that asked for the full text width. */
export const FULL_WIDTH_CLASS = "md2pdf-full-width";

const SUFFIX_RE = /\|(\d{1,3})%$/;

/** The width to set inside a section with this many columns, in percent of the
 *  element's own container, which is one column. */
export function columnShare(pagePercent: number, columns: number): number {
  const cols = Math.max(1, Math.round(columns));
  return Math.min(100, Math.max(1, Math.round(pagePercent * cols)));
}

/**
 * Applies the `|<n>%` suffix of every image's alt text as a width and takes the
 * suffix out of the alt, so it never shows up as a caption or in a screen
 * reader. `columns` is the column count of the section the image sits in.
 *
 * An image of 100% or more is also given {@link FULL_WIDTH_CLASS}, which marks
 * it for the layout as a figure that takes the whole measure.
 */
export function applyRelativeImageWidths(root: HTMLElement, columns = 1): void {
  root.querySelectorAll("img").forEach((img) => {
    const alt = img.getAttribute("alt");
    if (!alt) return;
    const m = alt.match(SUFFIX_RE);
    if (!m) return;

    const pagePercent = parseInt(m[1], 10);
    img.setAttribute("alt", alt.slice(0, m.index).trim());
    if (!Number.isFinite(pagePercent) || pagePercent <= 0) return;

    img.style.width = `${columnShare(pagePercent, columns)}%`;
    img.style.height = "auto";
    img.removeAttribute("width");
    img.removeAttribute("height");
    if (pagePercent >= 100) img.classList.add(FULL_WIDTH_CLASS);
  });
}

/** True for a block that holds a full-width image, so the layout can give it
 *  the whole measure instead of a column. */
export function isFullWidthBlock(el: HTMLElement): boolean {
  if (el.tagName === "IMG") return el.classList.contains(FULL_WIDTH_CLASS);
  return !!el.querySelector(`img.${FULL_WIDTH_CLASS}`);
}
