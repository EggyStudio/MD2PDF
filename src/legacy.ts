// Settings taken over from the plugins MD2PDF replaces (MD2PDF).
//
// On the very first start MD2PDF reads the data.json of Advanced PDF Export,
// Auto Heading Numbers and Automatic Table Of Contents, so the exports look
// and number the way the notes did before. Pure mapping, no file access.

import type { PDFExportSettings } from "./settings";
import { NUMBERING_PRESETS, parseNumberingPattern } from "./numbering";

type Data = Record<string, unknown>;

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Auto Heading Numbers (Kevin Albrecht). Its numbers were written into the
 *  notes; MD2PDF sets the same style at export instead. */
export function fromAutoHeadingNumbers(d: Data): Partial<PDFExportSettings> {
  const out: Partial<PDFExportSettings> = {};
  if (d.off === true) return out;
  out.headingNumbering = true;
  const first = num(d.firstLevel) ?? 1;
  out.headingNumberingStartLevel = Math.max(1, Math.min(6, first + (d.skipTopLevel === true ? 1 : 0)));
  const style = (v: unknown) => (typeof v === "string" && /^[1aAiI]$/.test(v) ? v : "1");
  const sep = typeof d.separator === "string" ? d.separator.trim() : "";
  const pattern = `${style(d.styleLevel1)}.${style(d.styleLevelOther)}${sep === "." ? "." : ""}`;
  if (parseNumberingPattern(pattern)) {
    const preset = NUMBERING_PRESETS.find((p) => p.pattern === pattern);
    out.headingNumberingStyle = preset ? pattern : "custom";
    if (!preset) out.headingNumberingCustom = pattern;
  }
  return out;
}

/** Automatic Table Of Contents (Johan Satgé). */
export function fromAutomaticToc(d: Data): Partial<PDFExportSettings> {
  const out: Partial<PDFExportSettings> = {};
  if (typeof d.defaultTitle === "string") {
    const t = d.defaultTitle.replace(/^#+\s*/, "").trim();
    if (t) out.tocTitle = t;
  }
  const min = num(d.defaultMinLevel);
  const max = num(d.defaultMaxLevel);
  if (min !== null) out.tocMinLevel = min > 0 ? min : 1;
  if (max !== null) out.tocMaxLevel = max > 0 ? max : 6;
  return out;
}
