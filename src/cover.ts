// Cover page templates (MD2PDF).
//
// A cover template is a Markdown note (HTML allowed) with placeholders:
//
//   {{title}}            frontmatter title/titel, else the note's file name
//   {{date}}             frontmatter date/datum, else today (DD.MM.YYYY)
//   {{date:YYYY-MM-DD}}  today in another format (YYYY YY MMMM MM M DD D)
//   {{heute}}            today, always
//   {{key}}              any frontmatter key, or a default from the settings
//   {{#key}}…{{/key}}    only when key has a value
//   {{^key}}…{{/key}}    only when key has no value
//   {{img:path}}         an image from the vault (path, or a key holding one)
//   {{fill}}             flexible space: pushes what follows down the page
//
// Templates live in a vault folder (settings: coverTemplateFolder). Two
// built-ins are always available and can be copied into the vault to edit.
// This module is pure string work; reading files and resolving image URLs
// is passed in by the caller.

import { Lang, Strings, strings } from "./i18n";

export interface CoverTemplateRef {
  /** "builtin:<key>" or "vault:<path>". */
  id: string;
  name: string;
}

export interface BuiltinCover {
  /** The name shown in the panel, in each language. */
  name: Record<Lang, string>;
  /** The template itself, whose field labels are the language's. */
  content: (t: Strings) => string;
}

/**
 * The covers every vault has. A built-in stays general: a title page and a
 * report's front sheet, whose rows a note fills through frontmatter and leaves
 * out where it says nothing. A cover for one school or one trade belongs in the
 * vault's own template folder, which `Copy built-in templates` fills to start
 * from.
 */
export const BUILTIN_COVERS: Record<string, BuiltinCover> = {
  plain: {
    name: { en: "Plain", de: "Schlicht" },
    content: () => `{{fill}}
<div class="md2pdf-cover-center">
<div class="md2pdf-cover-title">{{title}}</div>
{{#subtitle}}<div class="md2pdf-cover-subtitle">{{subtitle}}</div>{{/subtitle}}
</div>
{{fill}}
{{fill}}
<div class="md2pdf-cover-center md2pdf-cover-meta">
{{#author}}<div>{{author}}</div>{{/author}}
{{#course}}<div>{{course}}</div>{{/course}}
<div>{{date}}</div>
</div>
`,
  },
  report: {
    name: { en: "Report", de: "Bericht" },
    content: (t) => `<div class="md2pdf-cover-head">
{{#logo}}<div class="md2pdf-cover-logo">{{img:logo}}</div>{{/logo}}
{{#organization}}<div class="md2pdf-cover-org">{{organization}}</div>{{/organization}}
</div>
{{fill}}
<div class="md2pdf-cover-block">
{{#kind}}<div class="md2pdf-cover-kicker">{{kind}}</div>{{/kind}}
<div class="md2pdf-cover-title">{{title}}</div>
{{#subtitle}}<div class="md2pdf-cover-subtitle">{{subtitle}}</div>{{/subtitle}}
<div class="md2pdf-cover-rule"></div>
</div>
{{fill}}
<table class="md2pdf-cover-fields">
{{#author}}<tr><th>${t.coverAuthor}</th><td>{{author}}</td></tr>{{/author}}
{{#course}}<tr><th>${t.coverCourse}</th><td>{{course}}</td></tr>{{/course}}
{{#class}}<tr><th>${t.coverClass}</th><td>{{class}}</td></tr>{{/class}}
{{#school}}<tr><th>${t.coverSchool}</th><td>{{school}}</td></tr>{{/school}}
{{#organization}}<tr><th>${t.coverOrganization}</th><td>{{organization}}</td></tr>{{/organization}}
{{#supervisor}}<tr><th>${t.coverSupervisor}</th><td>{{supervisor}}</td></tr>{{/supervisor}}
<tr><th>${t.coverDate}</th><td>{{date}}</td></tr>
</table>
`,
  },
};

/** Text placed at the top of a template copied into the vault. An Obsidian
 *  comment, so it never shows up in the PDF. */
export function templateHelp(t: Strings): string {
  return `%%
${t.coverHelp}
%%
`;
}

/** Formats a date with the tokens YYYY YY MMMM MM M DD D. */
export function formatDate(d: Date, fmt: string, months: string[] = strings("en").months): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return fmt.replace(/YYYY|YY|MMMM|MM|M|DD|D/g, (t) => {
    switch (t) {
      case "YYYY": return String(d.getFullYear());
      case "YY":   return String(d.getFullYear()).slice(-2);
      case "MMMM": return months[d.getMonth()];
      case "MM":   return pad(d.getMonth() + 1);
      case "M":    return String(d.getMonth() + 1);
      case "DD":   return pad(d.getDate());
      default:     return String(d.getDate());
    }
  });
}

export function escapeHTML(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Parses "key: value" lines (the coverDefaults setting). */
export function parseDefaults(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([^:#]+?)\s*:\s*(.*?)\s*$/);
    if (m && m[1]) out[m[1].toLowerCase()] = m[2];
  }
  return out;
}

/** The fields a built-in cover reads, in the order the cover shows them. Each
 *  is an English key, which its German one aliases, so a note may say either. */
export const COVER_FIELDS = [
  "author", "subtitle", "kind", "course", "class", "school", "organization", "supervisor", "logo",
] as const;
export type CoverField = (typeof COVER_FIELDS)[number];

/** Turns values back into the "key: value" lines the setting holds, the known
 *  fields first and in order, anything else after them as it was. */
export function formatDefaults(values: Record<string, string>): string {
  const lines: string[] = [];
  for (const key of COVER_FIELDS) {
    const v = (values[key] ?? "").trim();
    if (v) lines.push(`${key}: ${v}`);
  }
  for (const [key, value] of Object.entries(values)) {
    if ((COVER_FIELDS as readonly string[]).includes(key)) continue;
    const v = (value ?? "").trim();
    if (v) lines.push(`${key}: ${v}`);
  }
  return lines.join("\n");
}

function stringify(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(stringify).filter(Boolean).join(", ");
  if (v instanceof Date) return formatDate(v, "DD.MM.YYYY");
  if (typeof v === "object") return "";
  return String(v);
}

/** Pairs of keys that stand for the same thing; a value for one fills the other. */
// An English key and its German one name the same field, so a note written in
// either language fills the same template.
const ALIASES: [string, string][] = [
  ["title", "titel"], ["subtitle", "untertitel"], ["author", "autor"], ["date", "datum"],
  ["kind", "art"], ["course", "fach"], ["class", "klasse"], ["school", "schule"],
  ["organization", "betrieb"], ["supervisor", "betreuer"], ["occupation", "beruf"],
  ["today", "heute"],
];

/** Builds the placeholder values: settings defaults, then frontmatter, then
 *  the always-present title/date/heute. Keys are lower-case. */
export function coverVariables(
  frontmatter: Record<string, unknown>,
  fileTitle: string,
  defaults: Record<string, string>,
  now: Date,
): Record<string, string> {
  const vars: Record<string, string> = { ...defaults };
  for (const [k, v] of Object.entries(frontmatter)) {
    const s = stringify(v);
    if (s) vars[k.toLowerCase()] = s;
  }
  for (const [a, b] of ALIASES) {
    if (!vars[a] && vars[b]) vars[a] = vars[b];
    if (!vars[b] && vars[a]) vars[b] = vars[a];
  }
  if (!vars.title) vars.title = vars.titel = fileTitle;
  const today = formatDate(now, "DD.MM.YYYY");
  if (!vars.date) vars.date = vars.datum = today;
  vars.heute = vars.today = today;
  return vars;
}

/** Strips wiki-link brackets and a `|width` suffix from an image reference. */
export function parseImageRef(ref: string): { path: string; width: string } {
  let r = ref.trim().replace(/^!?\[\[/, "").replace(/\]\]$/, "");
  let width = "";
  const bar = r.lastIndexOf("|");
  if (bar >= 0) {
    width = r.slice(bar + 1).trim();
    r = r.slice(0, bar);
  }
  return { path: r.trim(), width: /^\d+$/.test(width) ? width : "" };
}

const DROPPED = "\u0000";

/** Fills a template. `resolveImage` turns a vault path into a URL (or null). */
export function fillCoverTemplate(
  template: string,
  vars: Record<string, string>,
  resolveImage: (path: string) => string | null,
  now: Date,
  months: string[] = strings("en").months,
): string {
  const get = (k: string) => vars[k.trim().toLowerCase()] ?? "";
  let out = template;

  // Sections first, innermost last-defined: {{#k}}…{{/k}} and {{^k}}…{{/k}}.
  const SECTION = /\{\{([#^])\s*([^}]+?)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/g;
  for (let guard = 0; guard < 10 && SECTION.test(out); guard++) {
    SECTION.lastIndex = 0;
    out = out.replace(SECTION, (_m, kind: string, key: string, body: string) => {
      const has = get(key) !== "";
      return (kind === "#" ? has : !has) ? body : DROPPED;
    });
  }
  // A line left empty by a dropped section would end an HTML block early
  // (Markdown closes raw HTML at a blank line), so such lines go entirely.
  out = out
    .split("\n")
    .filter((line) => !(line.includes(DROPPED) && !line.split(DROPPED).join("").trim()))
    .join("\n")
    .split(DROPPED).join("");

  out = out.replace(/^[ \t]*\{\{\s*(fill|abstand)\s*\}\}[ \t]*$/gim, '<div class="md2pdf-fill"></div>');

  out = out.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr: string) => {
    const colon = expr.indexOf(":");
    const name = (colon >= 0 ? expr.slice(0, colon) : expr).trim().toLowerCase();
    const arg = colon >= 0 ? expr.slice(colon + 1).trim() : "";
    if ((name === "img" || name === "bild") && arg) {
      const { path, width } = parseImageRef(get(arg) || arg);
      const url = resolveImage(path);
      if (!url) return "";
      return `<img class="md2pdf-cover-img" src="${escapeHTML(url)}"${width ? ` width="${width}"` : ""} alt="">`;
    }
    if ((name === "date" || name === "datum" || name === "today" || name === "heute") && arg) {
      return escapeHTML(formatDate(now, arg, months));
    }
    return escapeHTML(get(name));
  });
  return out;
}

/** Reads the cover choice from frontmatter: a template name, or null for
 *  "not set". Returns "" when the note turns the cover off. */
export function coverChoiceFromFrontmatter(fm: Record<string, unknown>): string | null {
  for (const key of ["deckblatt", "cover"]) {
    if (!(key in fm)) continue;
    const v = fm[key];
    if (v === false || v === null) return "";
    const s = stringify(v).trim();
    if (!s || /^(keins?|none|nein|false|aus)$/i.test(s)) return "";
    return parseImageRef(s).path;
  }
  return null;
}

/** Matches a choice ("Bericht", "bericht", "Vorlagen/Deckblätter/Bericht.md",
 *  "builtin:bericht") against the available templates. */
export function findTemplate(choice: string, templates: CoverTemplateRef[]): CoverTemplateRef | null {
  const c = choice.trim().toLowerCase().replace(/\.md$/, "");
  if (!c) return null;
  return (
    templates.find((t) => t.id.toLowerCase() === c) ??
    templates.find((t) => t.id.toLowerCase().replace(/\.md$/, "") === `vault:${c}`) ??
    templates.find((t) => t.id.startsWith("vault:") && t.name.toLowerCase() === c) ??
    templates.find((t) => t.name.toLowerCase() === c) ??
    templates.find((t) => t.id.toLowerCase() === `builtin:${c}`) ??
    null
  );
}

export function builtinTemplateRefs(lang: Lang): CoverTemplateRef[] {
  return Object.entries(BUILTIN_COVERS).map(([k, v]) => ({ id: `builtin:${k}`, name: v.name[lang] }));
}
