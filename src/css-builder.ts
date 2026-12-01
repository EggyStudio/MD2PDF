// CSS generation.
//
// Turns a PDFExportSettings object into the actual CSS strings the preview
// (shadow DOM) and export (print HTML) paths both consume, plus the MathJax
// stylesheet-extraction helpers needed to make typeset formulas show up
// correctly in either path. Everything here is pure string-building; it
// doesn't touch the DOM beyond reading already-rendered MathJax stylesheets.

import { App, TFile, requestUrl } from "obsidian";
import { PAGE_SIZES, PDFExportSettings, CALLOUT_COLOR_KEYS, DEFAULT_SETTINGS } from "./settings";

// Small utilities

/** mm → px at 96 dpi, matching Electron's print pipeline. */
export const mmToPx = (mm: number) => (mm / 25.4) * 96;

/**
 * Returns the page dimensions in px for the current settings.
 * For "Custom", converts the user-entered mm values; for named sizes, looks up
 * PAGE_SIZES directly. Orientation swapping is handled by callers (doRender).
 */
export function resolvePageDims(s: PDFExportSettings): { w: number; h: number } {
  if (s.pageSize === "Custom") {
    return {
      w: Math.max(1, Math.round(mmToPx(s.customPageWidth))),
      h: Math.max(1, Math.round(mmToPx(s.customPageHeight))),
    };
  }
  return PAGE_SIZES[s.pageSize] ?? PAGE_SIZES["A4"];
}

export function escapeHTML(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Escapes `</style` in CSS text to prevent the HTML parser from ending the
// <style> block early, regardless of where the sequence appears.
export function escapeCSSForStyle(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

/** Keeps the image corner radius (px) in the slider's range of 0 to 100, so a
 *  hand-edited data.json can't produce an invalid radius. */
export function clampImageRadius(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
  return Math.min(100, Math.max(0, n));
}

/** Adds an alpha channel to a hex color, expanding shorthand #RGB first. */
export function withAlpha(color: string, alpha: string): string {
  const match = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(color);
  if (!match || !/^[\da-f]{2}$/i.test(alpha)) return color;
  const rgb = match[1].length === 3
    ? match[1].split("").map((c) => c + c).join("")
    : match[1];
  return `#${rgb}${alpha}`;
}

/** Converts a vault-relative path or bare filename to an app:// resource URL,
 *  or passes https:// / data: URLs through unchanged. Returns "" for blank input. */
export function resolveImageUrl(app: App, imagePath: string): string {
  const trimmed = imagePath.trim();
  if (!trimmed) return "";
  if (/^(https?:|data:)/i.test(trimmed)) return trimmed;
  const direct = app.vault.getAbstractFileByPath(trimmed);
  if (direct instanceof TFile) return app.vault.getResourcePath(direct);
  const resolved = app.metadataCache.getFirstLinkpathDest(trimmed, "");
  if (resolved instanceof TFile) return app.vault.getResourcePath(resolved);
  console.warn("[md2pdf] Could not resolve image path:", trimmed);
  return trimmed;
}

/** Maps a `backgroundImageSize` setting value to its CSS `background-size`
 *  and `background-repeat` values. Centralises logic that would otherwise be
 *  duplicated across the preview and export render paths. */
export function bgImageCssProps(size: PDFExportSettings["backgroundImageSize"]): { size: string; repeat: string } {
  return {
    size:   size === "fill" ? "100% 100%" : size === "tile" ? "auto" : size, // "cover", "contain"
    repeat: size === "tile" ? "repeat" : "no-repeat",
  };
}

// Code block syntax highlighting
// Obsidian highlights fenced code with Prism `.token.<name>` spans, but the
// theme CSS that colors them is stripped for export, so colors are reapplied
// here independently via the same classes.

type TokenGroup =
  | "comment" | "punctuation" | "property" | "selector"
  | "operator" | "keyword" | "function" | "regex";

// Groups Prism's token classes into the small set of categories most colour
// schemes distinguish. Multiple Prism classes commonly share one colour.
const TOKEN_GROUP_CLASSES: Record<TokenGroup, string[]> = {
  comment:     ["comment", "prolog", "doctype", "cdata"],
  punctuation: ["punctuation"],
  property:    ["property", "tag", "boolean", "number", "constant", "symbol", "deleted", "attr-name"],
  selector:    ["selector", "string", "char", "builtin", "inserted", "attr-value"],
  operator:    ["operator", "entity", "url"],
  keyword:     ["atrule", "keyword", "important"],
  function:    ["function", "class-name"],
  regex:       ["regex", "variable"],
};

interface CodeColorTheme {
  name: string;
  /** `<pre>` background. Falls back to the doc style's "Code background" when unset. */
  background?: string;
  /** Base `<pre><code>` text color. Falls back to the doc style's "Body text color" when unset. */
  text?: string;
  tokens?: Partial<Record<TokenGroup, string>>;
}

export const CODE_THEMES: Record<string, CodeColorTheme> = {
  none: { name: "None (plain)" },
  "github-light": {
    name: "GitHub Light",
    background: "#f6f8fa", text: "#24292e",
    tokens: {
      comment: "#6a737d", punctuation: "#24292e", property: "#005cc5",
      selector: "#032f62", operator: "#d73a49", keyword: "#d73a49",
      function: "#6f42c1", regex: "#032f62",
    },
  },
  "github-dark": {
    name: "GitHub Dark",
    background: "#0d1117", text: "#c9d1d9",
    tokens: {
      comment: "#8b949e", punctuation: "#c9d1d9", property: "#79c0ff",
      selector: "#a5d6ff", operator: "#ff7b72", keyword: "#ff7b72",
      function: "#d2a8ff", regex: "#a5d6ff",
    },
  },
  "atom-one-light": {
    name: "Atom One Light",
    background: "#fafafa", text: "#383a42",
    tokens: {
      comment: "#a0a1a7", punctuation: "#383a42", property: "#986801",
      selector: "#50a14f", operator: "#0184bc", keyword: "#a626a4",
      function: "#4078f2", regex: "#50a14f",
    },
  },
  "atom-one-dark": {
    name: "Atom One Dark",
    background: "#282c34", text: "#abb2bf",
    tokens: {
      comment: "#5c6370", punctuation: "#abb2bf", property: "#d19a66",
      selector: "#98c379", operator: "#56b6c2", keyword: "#c678dd",
      function: "#61afef", regex: "#98c379",
    },
  },
  monokai: {
    name: "Monokai",
    background: "#272822", text: "#f8f8f2",
    tokens: {
      comment: "#75715e", punctuation: "#f8f8f2", property: "#ae81ff",
      selector: "#e6db74", operator: "#f92672", keyword: "#f92672",
      function: "#a6e22e", regex: "#e6db74",
    },
  },
  dracula: {
    name: "Dracula",
    background: "#282a36", text: "#f8f8f2",
    tokens: {
      comment: "#6272a4", punctuation: "#f8f8f2", property: "#bd93f9",
      selector: "#f1fa8c", operator: "#ff79c6", keyword: "#ff79c6",
      function: "#50fa7b", regex: "#ff79c6",
    },
  },
  "tokyo-night": {
    name: "Tokyo Night",
    background: "#1a1b26", text: "#a9b1d6",
    tokens: {
      comment: "#565f89", punctuation: "#89ddff", property: "#ff9e64",
      selector: "#9ece6a", operator: "#89ddff", keyword: "#bb9af7",
      function: "#7aa2f7", regex: "#b4f9f8",
    },
  },
  "solarized-light": {
    name: "Solarized Light",
    background: "#fdf6e3", text: "#586e75",
    tokens: {
      comment: "#93a1a1", punctuation: "#586e75", property: "#cb4b16",
      selector: "#2aa198", operator: "#859900", keyword: "#859900",
      function: "#268bd2", regex: "#2aa198",
    },
  },
  "catppuccin-macchiato": {
    name: "Catppuccin Macchiato",
    background: "#24273a", text: "#cad3f5",
    tokens: {
      comment: "#939ab7", punctuation: "#b8c0e0", property: "#f5a97f",
      selector: "#a6da95", operator: "#91d7e3", keyword: "#c6a0f6",
      function: "#8aadf4", regex: "#f5bde6",
    },
  },
  "catppuccin-mocha": {
    name: "Catppuccin Mocha",
    background: "#1e1e2e", text: "#cdd6f4",
    tokens: {
      comment: "#9399b2", punctuation: "#bac2de", property: "#fab387",
      selector: "#a6e3a1", operator: "#89dceb", keyword: "#cba6f7",
      function: "#89b4fa", regex: "#f5c2e7",
    },
  },
};

/** Builds the `<pre>`/`<pre><code>` rules plus Prism `.token.*` colour mappings
 *  for the selected code theme. "None" keeps the previous plain styling
 *  (code background + body color, no token colours). */
function buildCodeBlockCSS(s: PDFExportSettings): string {
  const theme = CODE_THEMES[s.codeTheme] ?? CODE_THEMES.none;
  const background = theme.background ?? s.codeBackground;
  const text = theme.text ?? s.bodyColor;
  const codeFontFamily = resolveCodeFont(s);
  const ligatures = s.codeFontLigatures ? "normal" : "none";

  const tokenRules = Object.entries(theme.tokens ?? {})
    .map(([group, color]) => {
      const selector = TOKEN_GROUP_CLASSES[group as TokenGroup]
        .map((cls) => `.md2pdf-doc pre code .token.${cls}`)
        .join(", ");
      const italic = group === "comment" ? " font-style: italic;" : "";
      return `${selector} { color: ${color};${italic} }`;
    })
    .join("\n  ");

  return `
  .md2pdf-doc pre {
    background: ${background};
    border-radius: 4px;
    padding: 10px 12px;
    margin: 0 0 ${s.paragraphSpacing}em;
    overflow: hidden;
  }
  .md2pdf-doc pre code {
    font-family: ${codeFontFamily};
    font-variant-ligatures: ${ligatures};
    font-size: ${s.codeFontSize}em;
    color: ${text};
    white-space: pre-wrap;
    overflow-wrap: break-word;
    background: none;
    padding: 0;
  }
  ${tokenRules}`;
}

// Doc CSS builder

/** Returns relative luminance (0 to 1) of a CSS hex color. Non-hex values return 1
 *  (treated as light). */
function hexLuminance(hex: string): number {
  const full = hex.replace(
    /^#([\da-f])([\da-f])([\da-f])$/i,
    (_, r, g, b) => `#${r}${r}${g}${g}${b}${b}`,
  );
  if (!/^#[\da-f]{6}$/i.test(full)) return 1;
  const linearize = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const r = linearize(parseInt(full.slice(1, 3), 16) / 255);
  const g = linearize(parseInt(full.slice(3, 5), 16) / 255);
  const b = linearize(parseInt(full.slice(5, 7), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Returns the resolved CSS font-family string for the current settings. */
export function resolveFont(s: PDFExportSettings): string {
  return s.fontFamily === "__custom__" ? (s.customFontName.trim() || "inherit") : s.fontFamily;
}

/** Returns the resolved CSS font-family string for code blocks (inline and fenced). */
export function resolveCodeFont(s: PDFExportSettings): string {
  return s.codeFontFamily === "__custom__"
    ? (s.customCodeFontName.trim() || "'Courier New', monospace")
    : s.codeFontFamily;
}

/** Canonical callout color keys mapped to their official Obsidian data-callout type names
 *  and aliases. */
const CALLOUT_TYPE_ALIASES: Record<(typeof CALLOUT_COLOR_KEYS)[number], readonly string[]> = {
  calloutNoteColor:     ["note"],
  calloutInfoColor:     ["info", "todo"],
  calloutTipColor:      ["tip", "hint", "important"],
  calloutAbstractColor: ["abstract", "summary", "tldr"],
  calloutSuccessColor:  ["success", "check", "done"],
  calloutQuestionColor: ["question", "help", "faq"],
  calloutWarningColor:  ["warning", "caution", "attention"],
  calloutDangerColor:   ["danger", "error", "failure", "fail", "missing"],
  calloutBugColor:      ["bug"],
  calloutExampleColor:  ["example"],
  calloutQuoteColor:    ["quote", "cite"],
};

/** Normalises a 3- or 6-digit hex color to #rrggbb so 2-digit alpha suffixes can be
 *  appended safely. */
function normalizeHex6(hex: string, fallback: string): string {
  const trimmed = (hex ?? "").trim();
  const expanded = trimmed.replace(/^#([\da-f])([\da-f])([\da-f])$/i, (_, r, g, b) => `#${r}${r}${g}${g}${b}${b}`);
  return /^#[\da-f]{6}$/i.test(expanded) ? expanded : fallback;
}

/** Builds per-type callout CSS rules when `s.useCalloutColors` is enabled. */
function buildCalloutTypeCSS(s: PDFExportSettings): string {
  if (!s.useCalloutColors) return "";
  return CALLOUT_COLOR_KEYS.map((key) => {
    const c = normalizeHex6(s[key], DEFAULT_SETTINGS[key]);
    const types = CALLOUT_TYPE_ALIASES[key];
    const baseSel = types.map((t) => `.md2pdf-doc .callout[data-callout="${t}" i]`).join(", ");
    const titleSel = types.map((t) => `.md2pdf-doc .callout[data-callout="${t}" i] .callout-title`).join(", ");
    const iconSel = types.map((t) => `.md2pdf-doc .callout[data-callout="${t}" i] .callout-icon`).join(", ");
    const svgSel = types.map((t) => `.md2pdf-doc .callout[data-callout="${t}" i] .callout-icon svg`).join(", ");
    const bqSel = types.map((t) => `.md2pdf-doc .callout[data-callout="${t}" i] .callout-content blockquote`).join(", ");
    return `
  ${baseSel} {
    border-inline-start-color: ${c} !important;
    background: ${c}12 !important;
    box-shadow: inset 0 0 0 1px ${c}22 !important;
  }
  ${titleSel} {
    background: ${c}28 !important;
    border-bottom-color: ${c}33 !important;
    color: ${c} !important;
  }
  ${iconSel} { color: ${c} !important; }
  ${svgSel} { stroke: ${c} !important; }
  ${bqSel} { border-inline-start-color: ${c}66 !important; }`;
  }).join("\n");
}

/** Builds the full `.md2pdf-doc` stylesheet (typography, tables, callouts,
 *  mermaid, code blocks) shared verbatim by the preview shadow DOM and the
 *  export print HTML. */
export function buildDocCSS(s: PDFExportSettings, isRTL = false): string {
  const hs = s.headingScale;
  const fontFamily = resolveFont(s);
  const tableHeaderTextColor =
    hexLuminance(s.tableHeaderBg) < 0.35 ? "#fff" : s.headingColor;

  return `
  .md2pdf-doc {
    font-family: ${fontFamily};
    font-size: ${s.fontSize}px;
    line-height: ${s.lineHeight};
    color: ${s.bodyColor};
    box-sizing: border-box;
    ${isRTL ? "direction: rtl;" : ""}
  }
  .md2pdf-doc *, .md2pdf-doc *::before, .md2pdf-doc *::after { box-sizing: border-box; }
  .md2pdf-doc strong, .md2pdf-doc b { font-weight: 700; font-style: normal; color: ${s.boldColor}; }
  .md2pdf-doc h1 strong, .md2pdf-doc h1 b,
  .md2pdf-doc h2 strong, .md2pdf-doc h2 b,
  .md2pdf-doc h3 strong, .md2pdf-doc h3 b,
  .md2pdf-doc h4 strong, .md2pdf-doc h4 b,
  .md2pdf-doc h5 strong, .md2pdf-doc h5 b,
  .md2pdf-doc h6 strong, .md2pdf-doc h6 b { color: inherit; }
  .md2pdf-doc em, .md2pdf-doc i { font-style: italic; font-weight: inherit; }
  .md2pdf-doc mark { background: #ffe066; color: inherit; padding: 0 2px; border-radius: 2px; }
  .md2pdf-doc del, .md2pdf-doc s { text-decoration: line-through; }
  .md2pdf-doc h1 {
    font-size: ${Math.round(22 * hs)}px;
    font-weight: 700;
    color: ${s.headingColor};
    margin: 0 0 ${Math.round(12 * hs)}px;
    line-height: 1.2;
    ${s.h1BorderBottom ? `border-bottom: 2px solid ${s.accentColor}; padding-bottom: 6px;` : ""}
    ${s.centerH1 ? "text-align: center;" : ""}
  }
  .md2pdf-doc h2 {
    font-size: ${Math.round(17 * hs)}px;
    font-weight: 700;
    color: ${s.headingColor};
    margin: ${Math.round(20 * hs)}px 0 ${Math.round(10 * hs)}px;
    ${s.h2BorderBottom ? `border-bottom: 0.5px solid ${s.accentColor}55; padding-bottom: 5px;` : ""}
  }
  .md2pdf-doc h3 {
    font-size: ${Math.round(15 * hs)}px;
    font-weight: 700;
    color: ${s.headingColor};
    margin: ${Math.round(16 * hs)}px 0 ${Math.round(8 * hs)}px;
    letter-spacing: 0.01em;
  }
  .md2pdf-doc h4 { font-size: ${Math.round(13 * hs)}px; font-weight: 700; color: ${s.headingColor}; margin: 12px 0 6px; letter-spacing: 0.04em; }
  .md2pdf-doc h5 { font-size: ${Math.round(12 * hs)}px; font-weight: 600; color: ${s.headingColor}; margin: 10px 0 4px; font-style: italic; }
  .md2pdf-doc h6 { font-size: ${Math.round(11 * hs)}px; font-weight: 600; color: ${s.bodyColor}; margin: 8px 0 4px; font-style: italic; opacity: 0.75; }
  .md2pdf-doc p { margin: 0 0 ${s.paragraphSpacing}em; }
  /* Justified text needs hyphenation to avoid rivers, and hyphenation needs a
     language: the lang attribute is set on the content element, here and in
     the paginator's sandbox, so both break lines the same way. */
  ${s.justifyText ? `.md2pdf-doc p, .md2pdf-doc li, .md2pdf-doc blockquote p { text-align: justify; hyphens: auto; -webkit-hyphens: auto; }` : ""}
  .md2pdf-doc ul, .md2pdf-doc ol { padding-inline-start: 1.4em; margin: 0 0 ${s.paragraphSpacing}em; }
  .md2pdf-doc li { margin-bottom: 0.2em; line-height: ${s.lineHeight}; }
  .md2pdf-doc li:has(input[type="checkbox"]) { list-style: none; }
  .md2pdf-doc input[type="checkbox"] {
    appearance: none;
    -webkit-appearance: none;
    width: 0.9em;
    height: 0.9em;
    margin: 0;
    margin-inline-end: 0.45em;
    vertical-align: -0.1em;
    border: 1.5px solid ${withAlpha(s.bodyColor, "b3")};
    border-radius: 3px;
    background: transparent;
    display: inline-grid;
    place-content: center;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .md2pdf-doc input[type="checkbox"]::after {
    content: "";
    width: 0.72em;
    height: 0.72em;
    background: ${s.pageBackground};
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='m4 12 5 5L20 6' fill='none' stroke='%23000' stroke-linecap='round' stroke-linejoin='round' stroke-width='3'/%3E%3C/svg%3E") center / contain no-repeat;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='m4 12 5 5L20 6' fill='none' stroke='%23000' stroke-linecap='round' stroke-linejoin='round' stroke-width='3'/%3E%3C/svg%3E") center / contain no-repeat;
    transform: scale(0);
  }
  .md2pdf-doc input[type="checkbox"]:checked {
    background: ${s.accentColor};
    border: 1.5px solid ${withAlpha(s.accentColor, "b3")};
  }
  .md2pdf-doc input[type="checkbox"]:checked::after { transform: scale(1); }
  .md2pdf-doc li:has(> input[type="checkbox"]:checked) {
    color: ${withAlpha(s.bodyColor, "8c")};
    text-decoration: line-through;
  }
  .md2pdf-doc blockquote {
    border-inline-start: 3px solid ${s.blockquoteBorderColor};
    background: ${s.blockquoteBg};
    padding-block: 4px;
    padding-inline: 1em 0;
    margin: ${s.paragraphSpacing}em 0;
    font-style: italic;
    color: ${s.bodyColor}cc;
  }
  .md2pdf-doc code {
    font-family: ${resolveCodeFont(s)};
    font-variant-ligatures: ${s.codeFontLigatures ? "normal" : "none"};
    font-size: ${s.codeFontSize}em;
    background: ${s.codeBackground};
    padding: 1px 4px;
    border-radius: 3px;
    color: ${s.accentColor};
  }
  ${buildCodeBlockCSS(s)}
  .md2pdf-doc hr {
    border: none;
    border-top: 0.5px solid ${s.accentColor}44;
    margin: ${s.paragraphSpacing * 1.5}em 0;
  }
  .md2pdf-doc img { max-width: 100%; height: auto; display: block; margin: ${s.paragraphSpacing}em auto; border-radius: ${clampImageRadius(s.imageRadius)}px; }
  .md2pdf-doc a { color: ${s.accentColor}; ${s.linkUnderline ? "" : "text-decoration: none;"} }
  /* postProcessRenderedHTML removes the external-link class, but some themes
     re-inject it at render time. This rule is cheap defense-in-depth. */
  .md2pdf-doc a.external-link::after { display: none !important; content: none !important; }
  /* Hide copy-code buttons that survive postProcessRenderedHTML (e.g. re-injected by themes). */
  .md2pdf-doc .copy-code-button { display: none !important; }
  .md2pdf-doc table { width: 100%; border-collapse: collapse; margin: 0 0 ${s.paragraphSpacing}em; font-size: 0.92em; }
  .md2pdf-doc th {
    background: ${s.tableHeaderBg};
    color: ${tableHeaderTextColor};
    padding: 6px 10px;
    text-align: start;
    font-weight: 600;
    border: 0.5px solid ${s.tableBorderColor}33;
    font-size: 0.9em;
  }
  .md2pdf-doc td { padding: 5px 10px; border: 0.5px solid ${s.tableBorderColor}33; vertical-align: top; }
  /* Markdown column alignment (:--:) arrives as an align attribute on th/td, a
     presentational hint, which the th rule above outranks, so headers lost their
     alignment. start/end mirror the attribute in RTL, as Obsidian's own table CSS
     does, keeping header and body cells on the same edge in either direction. */
  .md2pdf-doc th[align="left"], .md2pdf-doc td[align="left"] { text-align: start; }
  .md2pdf-doc th[align="center"], .md2pdf-doc td[align="center"] { text-align: center; }
  .md2pdf-doc th[align="right"], .md2pdf-doc td[align="right"] { text-align: end; }
  ${s.tableStriped ? `.md2pdf-doc tbody tr:nth-child(even) { background: ${s.tableHeaderBg}55; }` : ""}

  /* Callouts. Override theme styles with !important so preview and export are
   * identical regardless of the active Obsidian theme. */
  .md2pdf-doc .callout {
    border-inline-start: 4px solid ${s.accentColor} !important;
    border-start-start-radius: 0 !important;
    border-start-end-radius: 5px !important;
    border-end-end-radius: 5px !important;
    border-end-start-radius: 0 !important;
    background: ${s.accentColor}12 !important;
    margin: ${s.paragraphSpacing * 1.2}em 0 !important;
    padding: 0 !important;
    overflow: hidden !important;
    box-shadow: inset 0 0 0 1px ${s.accentColor}22 !important;
    font-style: normal !important;
  }
  .md2pdf-doc .callout-title {
    display: flex !important;
    align-items: center !important;
    gap: 7px !important;
    padding: 7px 12px !important;
    background: ${s.accentColor}28 !important;
    border-bottom: 1px solid ${s.accentColor}33 !important;
    font-family: ${fontFamily} !important;
    font-size: 0.8em !important;
    font-weight: 800 !important;
    font-style: normal !important;
    letter-spacing: 0.08em !important;
    text-transform: uppercase !important;
    color: ${s.accentColor} !important;
    line-height: 1.3 !important;
  }
  .md2pdf-doc .callout-icon {
    display: inline-flex !important;
    align-items: center !important;
    flex-shrink: 0 !important;
    width: 15px !important;
    height: 15px !important;
    color: ${s.accentColor} !important;
  }
  .md2pdf-doc .callout-icon svg {
    width: 15px !important;
    height: 15px !important;
    stroke: ${s.accentColor} !important;
    fill: none !important;
    stroke-width: 2 !important;
  }
  .md2pdf-doc .callout-title-inner {
    flex: 1 !important;
    min-width: 0 !important;
  }
  .md2pdf-doc .callout-fold { display: none !important; }
  .md2pdf-doc .callout-content {
    padding: 9px 14px !important;
    color: ${s.bodyColor} !important;
    font-style: normal !important;
    background: transparent !important;
  }
  .md2pdf-doc .callout-content > p:first-child { margin-top: 0 !important; }
  .md2pdf-doc .callout-content > p:last-child  { margin-bottom: 0 !important; }
  /* Nested blockquotes inside callout content keep a subtler indent */
  .md2pdf-doc .callout-content blockquote {
    border-inline-start-color: ${s.accentColor}66 !important;
    background: transparent !important;
  }
  ${buildCalloutTypeCSS(s)}

  /* Mermaid diagrams. Center the SVG and prevent it overflowing the content
   * column.  The <style> block inside the SVG is intentionally left untouched;
   * mermaid embeds its own theme CSS there. */
  .md2pdf-doc .mermaid {
    display: flex;
    justify-content: center;
    margin: ${s.paragraphSpacing}em 0;
    overflow: hidden;
  }
  .md2pdf-doc .mermaid svg {
    max-width: 100%;
    height: auto;
    display: block;
  }
  ${buildMD2PDFCSS(s)}
  `.trim();
}

/** Styles for the MD2PDF additions: table of contents, columns, cover page. */
function buildMD2PDFCSS(s: PDFExportSettings): string {
  const hs = s.headingScale;
  return `
  /* Table of contents */
  .md2pdf-doc ul.md2pdf-toc { list-style: none; padding: 0; margin: 0 0 1em; }
  .md2pdf-doc ul.md2pdf-toc li.md2pdf-toc-item {
    list-style: none;
    margin: 0 0 0.3em;
    padding-inline-start: calc(var(--md2pdf-toc-depth, 0) * 1.6em);
  }
  .md2pdf-doc ul.md2pdf-toc li.md2pdf-toc-d0 { font-weight: 600; margin-top: 0.55em; }
  .md2pdf-doc a.md2pdf-toc-entry {
    display: flex;
    align-items: baseline;
    gap: 0.45em;
    color: inherit !important;
    text-decoration: none !important;
  }
  .md2pdf-doc .md2pdf-toc-num { flex: none; min-width: 1.6em; font-variant-numeric: tabular-nums; }
  .md2pdf-doc .md2pdf-toc-text { flex: 0 1 auto; }
  .md2pdf-doc .md2pdf-toc-leader { flex: 1 1 auto; min-width: 1.2em; align-self: flex-end; margin-bottom: 0.3em; }
  .md2pdf-doc .md2pdf-toc-dotted .md2pdf-toc-leader { border-bottom: 1.5px dotted ${withAlpha(s.bodyColor, "88")}; }
  .md2pdf-doc .md2pdf-toc-solid .md2pdf-toc-leader { border-bottom: 0.5px solid ${withAlpha(s.bodyColor, "66")}; }
  .md2pdf-doc .md2pdf-toc-page { flex: none; min-width: 1.6em; text-align: right; font-variant-numeric: tabular-nums; font-weight: inherit; }

  /* Columns: buckets side by side, counted as one page */
  .md2pdf-doc .md2pdf-cols { position: relative; align-items: start; }
  .md2pdf-doc .md2pdf-col { position: relative; min-width: 0; height: 100%; }
  .md2pdf-doc .md2pdf-cols-rule .md2pdf-col + .md2pdf-col::before {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(var(--md2pdf-col-gap, 24px) / -2);
    border-left: 0.5px solid ${withAlpha(s.accentColor, "55")};
  }

  /* Cover page */
  /* A figure across the whole measure: the page builder stacks it above or
     below a strip of columns and sets the room under it itself, so its own
     outer margins would throw the measured heights off. */
  .md2pdf-doc .md2pdf-band { margin-top: 0; }
  .md2pdf-doc .md2pdf-band img { display: block; margin-left: auto; margin-right: auto; }
  .md2pdf-doc .md2pdf-cover-page { display: flex; flex-direction: column; }
  .md2pdf-doc .md2pdf-cover-page > * { flex: none; }
  .md2pdf-doc .md2pdf-cover-page .md2pdf-fill { flex: 1 1 0; }
  /* If the renderer wraps the template in extra divs, every wrapper on the way
     to a {{fill}} becomes a growing flex column too, so the spacing still works. */
  .md2pdf-doc .md2pdf-cover-page div:has(.md2pdf-fill) {
    display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0;
  }
  .md2pdf-doc .md2pdf-cover-center { text-align: center; }
  .md2pdf-doc .md2pdf-cover-title {
    font-size: ${Math.round(30 * hs)}px;
    font-weight: 700;
    line-height: 1.2;
    color: ${s.headingColor};
    margin: 0 0 0.35em;
  }
  .md2pdf-doc .md2pdf-cover-subtitle { font-size: ${Math.round(17 * hs)}px; color: ${s.bodyColor}; opacity: 0.85; margin: 0 0 0.3em; }
  .md2pdf-doc .md2pdf-cover-kicker {
    font-size: 0.85em;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: ${s.accentColor};
    font-weight: 600;
    margin: 0 0 0.8em;
  }
  .md2pdf-doc .md2pdf-cover-rule { width: 64px; height: 3px; background: ${s.accentColor}; margin-top: 1.2em; }
  .md2pdf-doc .md2pdf-cover-meta { line-height: 1.7; }
  .md2pdf-doc .md2pdf-cover-head { display: flex; align-items: center; justify-content: space-between; gap: 1em; }
  .md2pdf-doc .md2pdf-cover-org { font-weight: 600; }
  .md2pdf-doc .md2pdf-cover-logo img, .md2pdf-doc .md2pdf-cover-head img { max-height: 64px; width: auto; }
  .md2pdf-doc img.md2pdf-cover-img { max-width: 100%; height: auto; }
  .md2pdf-doc table.md2pdf-cover-fields { border-collapse: collapse; width: auto; margin: 0; }
  .md2pdf-doc table.md2pdf-cover-fields th, .md2pdf-doc table.md2pdf-cover-fields td {
    border: none !important;
    background: transparent !important;
    padding: 0.2em 1.4em 0.2em 0 !important;
    text-align: left !important;
    vertical-align: top;
  }
  .md2pdf-doc table.md2pdf-cover-fields th { font-weight: 600; color: ${withAlpha(s.bodyColor, "aa")} !important; white-space: nowrap; }
  `;
}

// MathJax CSS extraction
// MathJax's CHTML output renders formulas via per-glyph CSS rules it writes
// incrementally at typeset time, rather than a static stylesheet. These
// helpers pull that generated CSS out so the preview shadow DOM and the
// export print HTML can both include it.

/** Collects MathJax's CSS for inclusion in shadow DOMs and the export HTML.
 *  Checked from three places, and missing any one silently drops specific
 *  glyphs, with no error, while everything else renders fine:
 *    1. `style[id^='MJX-']` elements' `.textContent`, with static `@font-face`
 *       rules plus whatever common characters were in the tag's original text.
 *    2. Those same elements' live `.sheet.cssRules`. MathJax's `adaptiveCSS`
 *       mode adds per-glyph rules via `insertRule()`, which updates the live
 *       sheet but never touches `.textContent`. Reading it directly makes
 *       source 1 redundant whenever `.sheet` is accessible; textContent is
 *       kept only as a fallback for the rare case a sheet can't be reached.
 *    3. `document.adoptedStyleSheets`. Constructable Stylesheets have no
 *       corresponding `<style>` DOM node, so no amount of
 *       `querySelectorAll('style')` can see them regardless of which
 *       property is read. */
export function getMathJaxCSS(): string {
  const styleEls = Array.from(
    activeDocument.head.querySelectorAll<HTMLStyleElement>("style[id^='MJX-']"),
  );

  const styleTagCSS = styleEls
    .map((el) => {
      try {
        if (el.sheet?.cssRules) {
          return Array.from(el.sheet.cssRules).map((rule) => rule.cssText).join("\n");
        }
      } catch {
        // sheet inaccessible on this element; fall back to textContent below
      }
      return el.textContent ?? "";
    })
    .join("\n");

  let adoptedCSS = "";
  try {
    const sheets = activeDocument.adoptedStyleSheets ?? [];
    adoptedCSS = sheets
      .map((sheet) => {
        try {
          return Array.from(sheet.cssRules).map((rule) => rule.cssText).join("\n");
        } catch {
          return ""; // rules inaccessible on this sheet; skip it, keep the rest
        }
      })
      .filter(Boolean)
      .join("\n");
  } catch (err) {
    // adoptedStyleSheets unsupported in this Electron/Chromium build, so degrade
    // to style-tag CSS only.
    console.warn("[md2pdf] adoptedStyleSheets read failed:", err);
  }

  return adoptedCSS ? `${styleTagCSS}\n${adoptedCSS}` : styleTagCSS;
}

/** Strips @font-face rules from CSS before injecting into shadow-DOM adoptedStyleSheets.
 *  Some Electron builds silently fail to load fonts declared there; MathJax's own
 *  document-head @font-face rules remain accessible to shadow-DOM content per spec. */
export function stripAtFontFaces(css: string): string {
  return css.replace(/@font-face\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)?\}/g, "");
}

// Matches url(...) references in CSS, used by getMathJaxCSSInlined to collect
// and replace font URLs with base64 data URIs. String.replace() and matchAll()
// both reset lastIndex to 0 on each call, so this g-flagged constant is safe to share.
const CSS_URL_RE = /url\(\s*["']?([^"')]+)["']?\s*\)/g;

/** Returns MathJax CSS with all font url() references replaced by base64 data URIs.
 *  The export BrowserWindow (loaded from a blob: URL) cannot resolve relative
 *  font paths. Read app:// resources in the source window before moving the CSS;
 *  on fetch error, retain the absolute URL and report the failed resource. */
export async function getMathJaxCSSInlined(): Promise<string> {
  const css = getMathJaxCSS();
  if (!css) return "";

  const urlSet = new Set<string>();
  for (const [, u] of css.matchAll(CSS_URL_RE)) {
    const trimmedU = u.trim();
    if (!trimmedU.startsWith("data:")) urlSet.add(trimmedU);
  }

  if (!urlSet.size) return css;

  const toDataUri = async (url: string): Promise<string> => {
    let absoluteURL = url;
    try {
      // MathJax 4 serves /lib/mathjax/... fonts from Obsidian's app:// origin.
      absoluteURL = new URL(url, activeDocument.baseURI).href;
      let buffer: ArrayBuffer;
      if (/^https?:/i.test(absoluteURL)) {
        // Keep remote fonts CORS-free; renderer fetch is needed for app:// resources.
        const res = await requestUrl(absoluteURL);
        if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
        buffer = res.arrayBuffer;
      } else {
        const res = await activeWindow.fetch(absoluteURL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        buffer = await res.arrayBuffer();
      }
      const bytes = new Uint8Array(buffer);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 8192) // chunk to avoid stack overflow
        bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length)));
      const b64  = btoa(bin);
      const low  = absoluteURL.toLowerCase();
      const mime = low.includes("woff2") ? "font/woff2"
                 : low.includes("woff")  ? "font/woff"
                 : low.includes(".ttf")  ? "font/ttf"
                 : "font/otf";
      return `data:${mime};base64,${b64}`;
    } catch (err) {
      console.warn("[md2pdf] failed to inline math font:", absoluteURL, err);
      return absoluteURL;
    }
  };

  const entries = await Promise.all(
    Array.from(urlSet).map(async (url) => [url, await toDataUri(url)] as const),
  );
  const resolved = new Map(entries);

  return css.replace(CSS_URL_RE, (match, raw: string) => {
    const data = resolved.get(raw.trim());
    return data && data !== raw.trim() ? `url('${data}')` : match;
  });
}

/** Polls `getMathJaxCSS()`'s output size until it stops changing for two
 *  consecutive checks, confirming MathJax's `adaptiveCSS` has finished writing
 *  per-glyph rules for this render pass, since DOM insertion of `mjx-container`
 *  alone doesn't guarantee that. Bounded by MAX_WAIT_MS so an already-settled
 *  stylesheet doesn't stall the export; resolves in ~2 polls in that case. */
export async function waitForMathJaxStylesheetStable(): Promise<void> {
  const POLL_MS = 60;
  const STABLE_ROUNDS = 2;
  const MAX_WAIT_MS = 2500;

  const start = Date.now();
  let lastLen = getMathJaxCSS().length;
  let stableRounds = 0;

  while (stableRounds < STABLE_ROUNDS && Date.now() - start < MAX_WAIT_MS) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, POLL_MS));
    const len = getMathJaxCSS().length;
    if (len === lastLen) {
      stableRounds++;
    } else {
      stableRounds = 0;
      lastLen = len;
    }
  }
}
