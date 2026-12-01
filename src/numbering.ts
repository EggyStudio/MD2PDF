// Heading numbering at export time (MD2PDF).
//
// The note itself stays unnumbered: numbers are added to the rendered headings
// only, so they are always in sequence and the style can change per export.
// Numbers typed into the note (for example by the Auto Heading Numbers plugin:
// "## 3. Sägen", "### 3.1. Zahnform") are removed first, so nothing is counted
// twice.
//
// A style is a pattern. Two kinds:
//
//   Chained   "1.1"  "1.1."  "A.1"  "I.1"  "A.A"  "a.a"
//             Each level shows the whole chain (2.1.3). One character per
//             level: 1 = 1 2 3, a / A = letters, i / I = Roman numerals; the
//             last one repeats for deeper levels. A final "." adds a dot (2.1.).
//
//   Outline   "A. I. 1. a) aa)"   (classic German Gliederung)
//             Space-separated, one token per level; each level shows only its
//             own counter with the token's punctuation. "aa" doubles the
//             letter (aa, bb, cc).

export interface NumberingPreset {
  pattern: string;
  label: string;
  /** Extra names accepted in frontmatter (`nummerierung: römisch`). */
  aliases: string[];
}

export const NUMBERING_PRESETS: NumberingPreset[] = [
  { pattern: "1.1.", label: "1. / 1.1. / 1.1.1.", aliases: ["zahlen", "dezimal", "decimal", "standard"] },
  { pattern: "1.1", label: "1 / 1.1 / 1.1.1", aliases: ["din", "din 1421"] },
  { pattern: "A.1", label: "A / A.1 / A.1.1", aliases: [] },
  { pattern: "I.1", label: "I / I.1 / I.1.1", aliases: ["römisch", "roemisch", "roman"] },
  { pattern: "A.A", label: "A / A.A / A.A.A", aliases: ["buchstaben", "letters"] },
  { pattern: "a.a", label: "a / a.a / a.a.a", aliases: [] },
  { pattern: "A. I. 1. a) aa)", label: "A. / I. / 1. / a) / aa)  (Gliederung)", aliases: ["gliederung", "outline", "jura"] },
];

export const DEFAULT_NUMBERING_PATTERN = "1.1.";

type CounterStyle = "1" | "a" | "A" | "i" | "I" | "aa" | "AA";

interface LevelFormat {
  style: CounterStyle;
  prefix: string;
  suffix: string;
}

export interface NumberingFormat {
  kind: "chain" | "outline";
  levels: LevelFormat[];
  /** Chain only: dot after the last part. */
  trailingDot: boolean;
}

const CHAIN_RE = /^[1aAiI](?:\.[1aAiI])*\.?$/;
/** One outline token: punctuation, a counter sign, punctuation ("(1)", "a)", "I."). */
const TOKEN_RE = /^([^\p{L}\p{N}]*)(aa|AA|1|a|A|i|I)([^\p{L}\p{N}]*)$/u;

/** Parses a pattern; null when it is not a valid one. */
export function parseNumberingPattern(pattern: string): NumberingFormat | null {
  const p = pattern.trim();
  if (!p) return null;
  if (CHAIN_RE.test(p)) {
    const trailingDot = p.endsWith(".");
    const levels = p.replace(/\.$/, "").split(".").map((c) => ({ style: c as CounterStyle, prefix: "", suffix: "" }));
    return { kind: "chain", levels, trailingDot };
  }
  const tokens = p.split(/\s+/);
  const levels: LevelFormat[] = [];
  for (const t of tokens) {
    const m = t.match(TOKEN_RE);
    if (!m) return null;
    levels.push({ prefix: m[1], style: m[2] as CounterStyle, suffix: m[3] });
  }
  return { kind: "outline", levels, trailingDot: false };
}

function toAlpha(n: number): string {
  let s = "";
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + ((k - 1) % 26)) + s;
  return s;
}

function toRoman(n: number): string {
  const table: [number, string][] = [
    [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
    [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
  ];
  let out = "";
  let k = n;
  for (const [v, r] of table) while (k >= v) { out += r; k -= v; }
  return out;
}

export function formatCounter(n: number, style: CounterStyle): string {
  switch (style) {
    case "1": return String(n);
    case "a": return toAlpha(n);
    case "A": return toAlpha(n).toUpperCase();
    case "i": return toRoman(n);
    case "I": return toRoman(n).toUpperCase();
    case "aa": return toAlpha(n).repeat(2);
    case "AA": return toAlpha(n).toUpperCase().repeat(2);
  }
}

/** The label for one heading. `counters[0]` is the first numbered level. */
export function formatNumber(counters: number[], f: NumberingFormat): string {
  const at = (i: number) => f.levels[Math.min(i, f.levels.length - 1)];
  if (f.kind === "outline") {
    const i = counters.length - 1;
    const l = at(i);
    return `${l.prefix}${formatCounter(counters[i], l.style)}${l.suffix}`;
  }
  const core = counters.map((c, i) => formatCounter(c, at(i).style)).join(".");
  return f.trailingDot ? `${core}.` : core;
}

/** The pattern chosen in the settings (preset or custom). */
export function patternFromSettings(s: { headingNumberingStyle: string; headingNumberingCustom: string }): string {
  const p = s.headingNumberingStyle === "custom" ? s.headingNumberingCustom : s.headingNumberingStyle;
  return parseNumberingPattern(p) ? p : DEFAULT_NUMBERING_PATTERN;
}

/** The pattern for one export: frontmatter first, then the settings. "" = no numbering. */
export function effectiveNumberingPattern(
  s: { headingNumbering: boolean; headingNumberingStyle: string; headingNumberingCustom: string },
  frontmatter: Record<string, unknown>,
): string {
  const fromSettings = patternFromSettings(s);
  const fm = numberingFromFrontmatter(frontmatter, fromSettings);
  if (fm !== null) return fm;
  return s.headingNumbering ? fromSettings : "";
}

/** Resolves a frontmatter value or preset name to a pattern. Returns "" for
 *  "off", null when the value means nothing to us. */
export function resolveNumberingChoice(value: unknown, fallbackPattern: string): string | null {
  if (value === false || value === null) return "";
  if (value === true) return fallbackPattern;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const v = String(value).trim();
  if (!v) return null;
  if (/^(keine?|none|nein|false|aus|off)$/i.test(v)) return "";
  if (/^(ja|yes|true|an|on)$/i.test(v)) return fallbackPattern;
  const lower = v.toLowerCase();
  const preset = NUMBERING_PRESETS.find((p) => p.pattern === v || p.aliases.includes(lower));
  if (preset) return preset.pattern;
  return parseNumberingPattern(v) ? v : null;
}

/** Reads `nummerierung:` / `numbering:` from frontmatter. */
export function numberingFromFrontmatter(fm: Record<string, unknown>, fallbackPattern: string): string | null {
  for (const key of ["nummerierung", "numbering"]) {
    if (key in fm) return resolveNumberingChoice(fm[key], fallbackPattern);
  }
  return null;
}

// Typed numbers

/** A number typed at the start of a heading: "3. ", "3.1. ", "3.1 ". A bare
 *  "2024 " is left alone, since it is more likely part of the title. */
const TYPED_NUMBER_RE = /^\s*(?:\d+(?:\.\d+)*\.|\d+(?:\.\d+)+)(?:\s+|$)/;

export function stripTypedNumber(text: string): string {
  return text.replace(TYPED_NUMBER_RE, "");
}

/** Removes typed numbers from Markdown heading lines at or below `startLevel`
 *  (fenced code untouched). Used by the clean-up commands. */
export function removeTypedHeadingNumbers(md: string, startLevel: number): { md: string; count: number } {
  const lines = md.split("\n");
  let inFence = false;
  let fenceMarker = "";
  let inFrontmatter = lines[0] === "---";
  let count = 0;
  for (let i = inFrontmatter ? 1 : 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFrontmatter) {
      if (line === "---" || line === "...") inFrontmatter = false;
      continue;
    }
    const fence = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (!inFence) { inFence = true; fenceMarker = fence[1]; continue; }
      if (fence[1][0] === fenceMarker[0] && fence[1].length >= fenceMarker.length) { inFence = false; continue; }
    }
    if (inFence) continue;
    const h = line.match(/^(#{1,6})([ \t]+)(.*)$/);
    if (!h || h[1].length < startLevel) continue;
    const rest = stripTypedNumber(h[3]);
    if (rest !== h[3] && rest.trim()) {
      lines[i] = `${h[1]}${h[2]}${rest}`;
      count++;
    }
  }
  return { md: lines.join("\n"), count };
}

// Rendered headings

/** First non-empty text node of a heading, skipping Obsidian's fold arrow. */
function firstTextNode(h: HTMLElement): Text | null {
  const walker = h.ownerDocument.createTreeWalker(h, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest(".heading-collapse-indicator, .md2pdf-heading-num")) continue;
    if ((n.textContent ?? "").trim()) return n as Text;
  }
  return null;
}

export interface NumberHeadingsOptions {
  startLevel: number;
  pattern: string;
  /** Remove numbers typed into the note before numbering. */
  stripTyped: boolean;
}

/** Computes the label of every heading from its level alone, so the PDF, the
 *  editor, reading view and the live TOC all agree. A heading above
 *  `startLevel` (normally the H1 title) gets null and restarts the count, as
 *  in MarkdownToPDF. A skipped level counts as 1: "1.1.1", never "1.0.1". */
export function computeHeadingNumbers(levels: number[], startLevel: number, pattern: string): (string | null)[] {
  const format = parseNumberingPattern(pattern);
  if (!format) return levels.map(() => null);
  const counters = [0, 0, 0, 0, 0, 0, 0];
  return levels.map((level) => {
    if (level < startLevel) {
      counters.fill(0);
      return null;
    }
    counters[level]++;
    for (let l = level + 1; l <= 6; l++) counters[l] = 0;
    const chain: number[] = [];
    for (let l = startLevel; l <= level; l++) chain.push(counters[l] || 1);
    return formatNumber(chain, format);
  });
}

/** True when a heading's text starts with a typed number ("3.1. Zahnform"). */
export function hasTypedNumber(text: string): boolean {
  return stripTypedNumber(text) !== text;
}

/** Heading lines of a Markdown text (ATX only), skipping frontmatter and
 *  fenced code. `from` is the offset of the line, `prefix` the length of the
 *  "## " part. Used by the editor display. */
export interface HeadingLine { line: number; from: number; prefix: number; level: number; text: string }

export function scanHeadingLines(md: string): HeadingLine[] {
  const out: HeadingLine[] = [];
  const lines = md.split("\n");
  let offset = 0;
  let inFence = false;
  let fenceMarker = "";
  let inFrontmatter = lines[0] === "---";
  for (let i = 0; i < lines.length; offset += lines[i].length + 1, i++) {
    const line = lines[i];
    if (inFrontmatter) {
      if (i > 0 && (line === "---" || line === "...")) inFrontmatter = false;
      continue;
    }
    const fence = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (!inFence) { inFence = true; fenceMarker = fence[1]; continue; }
      if (fence[1][0] === fenceMarker[0] && fence[1].length >= fenceMarker.length) { inFence = false; continue; }
    }
    if (inFence) continue;
    const h = line.match(/^(#{1,6})[ \t]+(?=\S)/);
    if (!h) continue;
    out.push({ line: i, from: offset, prefix: h[0].length, level: h[1].length, text: line.slice(h[0].length).trim() });
  }
  return out;
}

/** Prefixes rendered headings at or below `startLevel` with their number in a
 *  `span.md2pdf-heading-num`. */
export function numberHeadings(headings: HTMLElement[], o: NumberHeadingsOptions): void {
  const labels = computeHeadingNumbers(headings.map((h) => parseInt(h.tagName[1], 10)), o.startLevel, o.pattern);
  headings.forEach((h, i) => {
    const label = labels[i];
    if (label === null) return;
    if (o.stripTyped) {
      const t = firstTextNode(h);
      if (t) {
        const rest = stripTypedNumber(t.data);
        if (rest !== t.data && (rest.trim() || (h.textContent ?? "").trim() !== t.data.trim())) t.data = rest;
      }
    }
    const span = h.ownerDocument.createElement("span");
    span.className = "md2pdf-heading-num";
    span.textContent = label;
    h.insertBefore(h.ownerDocument.createTextNode(" "), h.firstChild);
    h.insertBefore(span, h.firstChild);
  });
}
