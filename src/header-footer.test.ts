import { describe, expect, it } from "vitest";
import { barInnerHTML, barSlots, slotRules } from "./header-footer";

const plain = (s: string) => s;

describe("barSlots", () => {
  it("is empty for a bar without text", () => {
    expect(barSlots("", "", "")).toEqual([]);
  });

  // A centered footer text and a page number on the right used to show the
  // text alone, since a filled middle slot dropped both sides.
  it("keeps the sides beside a filled middle", () => {
    expect(barSlots("", "Report", "3 / 10").map((s) => s.text)).toEqual(["", "Report", "3 / 10"]);
    expect(barSlots("3 / 10", "Report", "").map((s) => s.text)).toEqual(["3 / 10", "Report", ""]);
  });

  it("keeps an empty middle, so the sides stay at the edges", () => {
    expect(barSlots("Draft", "", "3").map((s) => s.place)).toEqual(["left", "center", "right"]);
  });
});

describe("barInnerHTML", () => {
  it("writes every slot's text", () => {
    const html = barInnerHTML("Draft", "Report", "3 / 10", plain);
    expect(html).toContain(">Draft<");
    expect(html).toContain(">Report<");
    expect(html).toContain(">3 / 10<");
  });

  it("escapes the text", () => {
    const html = barInnerHTML("", "<b>", "", (s) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
    expect(html).toContain("&lt;b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("is empty for a bar without text", () => {
    expect(barInnerHTML("", "", "", plain)).toBe("");
  });
});

describe("slotRules", () => {
  it("gives the sides equal room around the middle", () => {
    const rules = slotRules();
    expect(rules).toMatch(/\.md2pdf-hf-left \{ flex:1 1 0;/);
    expect(rules).toMatch(/\.md2pdf-hf-right \{ flex:1 1 0;/);
    expect(rules).toMatch(/\.md2pdf-hf-center \{ flex:0 1 auto;/);
  });
});
