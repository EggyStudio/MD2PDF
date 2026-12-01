import { describe, expect, it } from "vitest";
import { layoutIsCurrent } from "./layout-stamp";

describe("layoutIsCurrent", () => {
  it("holds for the text and render the pages were made from", () => {
    expect(layoutIsCurrent({ source: "# A", token: 3 }, "# A", 3)).toBe(true);
  });

  it("fails when there are no pages yet", () => {
    expect(layoutIsCurrent(null, "# A", 0)).toBe(false);
  });

  // The panel's text changes without a render, so an export that took the old
  // pages printed the text as it stood at the last render.
  it("fails once the panel's text has changed", () => {
    expect(layoutIsCurrent({ source: "# A", token: 3 }, "# A\n\nmore", 3)).toBe(false);
  });

  // A setting change asks for a render after a delay. Until it has run, the
  // pages still show the old setting.
  it("fails while a later render waits or runs", () => {
    expect(layoutIsCurrent({ source: "# A", token: 3 }, "# A", 4)).toBe(false);
  });
});
