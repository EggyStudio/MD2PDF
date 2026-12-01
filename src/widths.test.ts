// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { FULL_WIDTH_CLASS, applyRelativeImageWidths, columnShare } from "./widths";

// Obsidian installs setCssStyles on the DOM prototypes; happy-dom does not.
(HTMLElement.prototype as unknown as {
  setCssStyles(this: HTMLElement, styles: Partial<CSSStyleDeclaration>): void;
}).setCssStyles = function (styles) {
  Object.assign(this.style, styles);
};

/** Renders what Obsidian leaves behind for `![alt|n%](path)`: the suffix stays
 *  in the alt text, because only a plain number is read as a size. */
function render(alt: string): HTMLImageElement {
  const root = document.createElement("div");
  root.innerHTML = `<p><img src="a.png" alt="${alt}"></p>`;
  return root.querySelector("img") as HTMLImageElement;
}

function apply(alt: string, columns = 1): HTMLImageElement {
  const img = render(alt);
  applyRelativeImageWidths(img.ownerDocument.body.appendChild(img.closest("p") as HTMLElement), columns);
  return img;
}

describe("columnShare", () => {
  it("is the share itself in a single column", () => {
    expect(columnShare(50, 1)).toBe(50);
    expect(columnShare(100, 1)).toBe(100);
  });

  it("fills the column once the share reaches a column's worth", () => {
    expect(columnShare(50, 2)).toBe(100);
    expect(columnShare(25, 2)).toBe(50);
    expect(columnShare(34, 3)).toBe(100);
  });

  it("never goes past the column", () => {
    expect(columnShare(100, 3)).toBe(100);
  });
});

describe("applyRelativeImageWidths", () => {
  it("turns the suffix into a width and cleans the alt text", () => {
    const img = apply("Abbildung 1: Verlauf|60%");
    expect(img.style.width).toBe("60%");
    expect(img.style.height).toBe("auto");
    expect(img.getAttribute("alt")).toBe("Abbildung 1: Verlauf");
  });

  it("marks a full-width image", () => {
    expect(apply("Tabelle 1|100%").classList.contains(FULL_WIDTH_CLASS)).toBe(true);
    expect(apply("Tabelle 1|60%").classList.contains(FULL_WIDTH_CLASS)).toBe(false);
  });

  it("measures the share against the page, not the column", () => {
    expect(apply("Bild|50%", 2).style.width).toBe("100%");
    expect(apply("Bild|25%", 2).style.width).toBe("50%");
  });

  it("leaves a pixel size and a plain alt text alone", () => {
    const px = apply("Bild|340");
    expect(px.style.width).toBe("");
    expect(px.getAttribute("alt")).toBe("Bild|340");
    expect(apply("Bild").style.width).toBe("");
  });

  it("drops a zero share without setting a width", () => {
    const img = apply("Bild|0%");
    expect(img.style.width).toBe("");
    expect(img.getAttribute("alt")).toBe("Bild");
  });
});
