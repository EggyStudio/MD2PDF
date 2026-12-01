import { describe, expect, it } from "vitest";
import { Strings, langOf, resolveLang, strings } from "./i18n";

describe("langOf", () => {
  it("reads a language tag", () => {
    expect(langOf("de")).toBe("de");
    expect(langOf("de-AT")).toBe("de");
    expect(langOf("en-US")).toBe("en");
  });

  it("is null for a language it does not speak", () => {
    expect(langOf("fr")).toBeNull();
    expect(langOf("")).toBeNull();
    expect(langOf(null)).toBeNull();
  });
});

describe("resolveLang", () => {
  it("takes the setting when it names a language", () => {
    expect(resolveLang("de", "en")).toBe("de");
    expect(resolveLang("en", "de")).toBe("en");
  });

  it("follows the app under auto", () => {
    expect(resolveLang("auto", "de")).toBe("de");
    expect(resolveLang("auto", "en-GB")).toBe("en");
  });

  it("falls back to English where the app speaks neither", () => {
    expect(resolveLang("auto", "fr")).toBe("en");
    expect(resolveLang("auto", null)).toBe("en");
  });
});

describe("strings", () => {
  it("has the same keys in both languages", () => {
    const en = Object.keys(strings("en")).sort();
    const de = Object.keys(strings("de")).sort();
    expect(de).toEqual(en);
  });

  it("leaves no string empty", () => {
    for (const lang of ["en", "de"] as const) {
      for (const [key, value] of Object.entries(strings(lang))) {
        if (typeof value === "string") expect(value, `${lang}.${key}`).not.toBe("");
      }
    }
  });

  it("names twelve months in both", () => {
    expect(strings("en").months).toHaveLength(12);
    expect(strings("de").months).toHaveLength(12);
  });

  it("counts one page and many", () => {
    expect(strings("en").pages(1)).toBe("1 page");
    expect(strings("en").pages(7)).toBe("7 pages");
    expect(strings("de").pages(1)).toBe("1 Seite");
    expect(strings("de").pages(7)).toBe("7 Seiten");
  });

  it("gives patterns that match a caption in either language", () => {
    for (const lang of ["en", "de"] as const) {
      const s: Strings = strings(lang);
      const caption = new RegExp(s.captionPattern, "i");
      const note = new RegExp(s.notePattern, "i");
      expect(caption.test("Figure 3")).toBe(true);
      expect(caption.test("Abbildung 3")).toBe(true);
      expect(note.test("Note. From …")).toBe(true);
      expect(note.test("Anmerkung. Aus …")).toBe(true);
      expect(note.test("Nothing in particular")).toBe(false);
    }
  });
});
