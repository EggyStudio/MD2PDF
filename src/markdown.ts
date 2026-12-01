// Markdown preprocessing + render pipeline.
//
// Everything involved in turning a note's raw markdown text into clean,
// paginator-ready HTML: text-level prep (line-ending normalisation,
// frontmatter stripping, manual page-break splitting, RTL detection),
// then handing sections off to Obsidian's MarkdownRenderer and waiting out
// its async post-processors (Mermaid, MathJax) before cleaning up the result.

import { App, Component, MarkdownRenderer, finishRenderMath } from "obsidian";
import { waitForMathJaxStylesheetStable } from "./css-builder";

// Markdown text helpers

/** Normalises line endings to LF so the rest of the pipeline never sees CRLF or CR. */
export function normalizeMarkdown(raw: string): string {
  return raw.replace(/\r\n|\r/g, "\n");
}

/** A line holding one closing tag and nothing else, such as `</div>`. */
const CLOSING_TAG_LINE = /^[ \t]*<\/[a-zA-Z][^>]*>[ \t]*$/;
/** A rule on a line of its own, written with hyphens, stars or underscores. */
const RULE_LINE = /^[ \t]*(?:-[ \t]*){3,}$|^[ \t]*(?:\*[ \t]*){3,}$|^[ \t]*(?:_[ \t]*){3,}$/;

/**
 * Ends a block with a blank line where the note runs straight on into text, for
 * the two blocks that swallow what follows them.
 *
 * Markdown reads a block of raw HTML to the next blank line, so a title block
 * written as
 *
 * ```
 * </div>
 * ---
 * The sentence the paper opens with.
 * ```
 *
 * takes the rule and the sentence into the block, where they are never set. The
 * rule holds the line after it the same way. A blank line after each of them
 * gives the note back its sentence and leaves the rule the rule it was written
 * as.
 *
 * Only a line that holds one closing tag and nothing else counts, so an inline
 * `</span>` at the end of a sentence is left where it is, and a rule that
 * underlines a paragraph is a heading rather than a rule, which this leaves
 * alone as well.
 */
export function separateBlocks(md: string): string {
  const lines = md.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out.push(line);
    const next = lines[i + 1];
    if (next === undefined || next.trim() === "") continue;
    // A rule under a paragraph is that paragraph's heading, not a rule. What
    // stands over it is read from the lines already written out, since a blank
    // line put in above makes the rule a rule after all.
    const above = out[out.length - 2];
    const underlines = RULE_LINE.test(line) && above !== undefined && above.trim() !== "";
    if (CLOSING_TAG_LINE.test(line) || (RULE_LINE.test(line) && !underlines)) out.push("");
  }
  return out.join("\n");
}

// Opening YAML frontmatter block, up to and including its closing delimiter
// and the newline that follows it. Input must be LF-normalised.
const FRONTMATTER_BLOCK = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

/** The raw YAML of an opening frontmatter block, or null. Input must be LF-normalised. */
export function frontmatterSource(md: string): string | null {
  return FRONTMATTER_BLOCK.exec(md)?.[1] ?? null;
}

/** Strips an opening YAML frontmatter block (--- … ---). Input must be LF-normalised. */
export function stripFrontmatter(md: string): string {
  return md.replace(FRONTMATTER_BLOCK, "");
}

/**
 * Turns an opening YAML frontmatter block (--- … ---) into a fenced `yaml`
 * code block. Input must be LF-normalised. Returns the input unchanged when
 * there is no block.
 *
 * Obsidian's MarkdownRenderer does render frontmatter, as a `.frontmatter`
 * `<pre>`, but one of its own post-processors hides that element, so passing
 * the raw block through makes it disappear. Re-fencing it as ordinary code
 * keeps the contents visible, both in the preview and in the PDF.
 *
 * The fence must be longer than any backtick run that starts a line in the
 * body, or that line would close the block early.
 */
export function frontmatterAsCodeBlock(md: string): string {
  const match = FRONTMATTER_BLOCK.exec(md);
  if (!match) return md;

  let longestRun = 0;
  for (const line of match[1].split("\n")) {
    const run = /^ {0,3}(`{3,})/.exec(line)?.[1].length ?? 0;
    longestRun = Math.max(longestRun, run);
  }
  const fence = "`".repeat(Math.max(3, longestRun + 1));

  return `${fence}yaml\n${match[1]}\n${fence}\n${md.slice(match[0].length)}`;
}

export interface MarkdownSection {
  content: string;
  orientation: "portrait" | "landscape";
  /** Columns per page for this section (MD2PDF). Unset: the global setting. */
  columns?: number;
}

const PAGE_BREAK_RE = /^[ \t]*\/{3}((?:[ \t]+\S+)*)[ \t]*$/;
/** Column tokens after `///`: 2col, 2cols, cols=2, columns=2, spalten=2, 2spaltig. */
const COLUMN_TOKEN_RE = /^(?:([1-4])-?(?:col|cols|columns|spalten|spaltig)|(?:cols?|columns|spalten)[=:]([1-4]))$/i;

/** Reads the options after `///`. Null when the line is not a page break
 *  (an unknown word means it is ordinary text that happens to start with ///). */
export function parsePageBreak(line: string): { orientation?: "portrait" | "landscape"; columns?: number } | null {
  const m = line.match(PAGE_BREAK_RE);
  if (!m) return null;
  const out: { orientation?: "portrait" | "landscape"; columns?: number } = {};
  for (const token of m[1].trim().split(/\s+/).filter(Boolean)) {
    const t = token.toLowerCase();
    if (t === "landscape" || t === "portrait") { out.orientation = t; continue; }
    const c = token.match(COLUMN_TOKEN_RE);
    if (c) { out.columns = parseInt(c[1] ?? c[2], 10); continue; }
    return null;
  }
  return out;
}

const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

/**
 * Follows fenced code blocks line by line. The function it returns is fed each
 * line in order and answers whether that line belongs to a fenced block, the
 * opening and closing fences included. A fence closes on a line of the same
 * character, at least as long, with nothing after it, and a backtick fence's
 * info string holds no backtick (CommonMark). Indentation is not held against a
 * fence, since one inside a list item stands indented.
 */
export function fenceTracker(): (line: string) => boolean {
  let open = "";
  return (line) => {
    const m = FENCE_RE.exec(line);
    if (!open) {
      if (!m || (m[1][0] === "`" && m[2].includes("`"))) return false;
      open = m[1];
      return true;
    }
    if (m && m[1][0] === open[0] && m[1].length >= open.length && !m[2].trim()) open = "";
    return true;
  };
}

/** Puts a `///` page break before each top-level (`# `) and, when asked, each
 *  second-level (`## `) heading. The first line of the text gets none, and a
 *  `#` line inside fenced code is code, not a heading. */
export function insertHeadingBreaks(md: string, breakH1: boolean, breakH2: boolean): string {
  if (!breakH1 && !breakH2) return md;
  const inFence = fenceTracker();
  const out: string[] = [];
  for (const line of md.split("\n")) {
    if (!inFence(line) && out.length > 0) {
      if ((breakH1 && /^ {0,3}#[ \t]/.test(line)) || (breakH2 && /^ {0,3}##[ \t]/.test(line))) {
        out.push("///");
      }
    }
    out.push(line);
  }
  return out.join("\n");
}

/** Splits on `///` manual page-break markers, trimming and dropping empty
 *  sections. Orientation and column count after a marker stay in effect
 *  until the next marker that sets them. A `///` line inside fenced code is
 *  code (a doc comment in Rust or C#), not a break. */
export function splitMarkdownSections(
  md: string,
  defaultOrientation: "portrait" | "landscape" = "portrait",
): MarkdownSection[] {
  const lines = md.replace(/\r\n|\r/g, "\n").split("\n");
  const sections: MarkdownSection[] = [];
  let currentLines: string[] = [];
  let activeOrientation: "portrait" | "landscape" = defaultOrientation;
  let activeColumns: number | undefined;

  const flush = () => {
    const content = currentLines.join("\n").trim();
    if (content) {
      const section: MarkdownSection = { content, orientation: activeOrientation };
      if (activeColumns !== undefined) section.columns = activeColumns;
      sections.push(section);
    }
    currentLines = [];
  };

  const inFence = fenceTracker();
  for (const line of lines) {
    const brk = inFence(line) ? null : parsePageBreak(line);
    if (brk) {
      flush();
      if (brk.orientation) activeOrientation = brk.orientation;
      if (brk.columns !== undefined) activeColumns = brk.columns;
    } else {
      currentLines.push(line);
    }
  }
  flush();

  return sections;
}

/** A chapter heading: the level the body of a paper starts at. */
const CHAPTER_RE = /^[ \t]*##[ \t]+\S/;

/**
 * Splits the front matter off the section that opens the document, so it can be
 * set in one column while the body runs in several: title, subtitle, abstract
 * and the table of contents stand above the first chapter, and a heading or a
 * contents list broken across columns reads badly.
 *
 * The cut is the first `## ` line that is not inside a fenced code block.
 * Sections before it keep one column, the rest keeps whatever it had. A section
 * whose column count came from a `/// 2col` marker is left alone: an explicit
 * marker is the author's decision and outranks this. A note with no chapter
 * heading has no front matter to speak of and comes back unchanged, as does one
 * that opens with its first chapter.
 */
export function startColumnsAtFirstChapter(sections: MarkdownSection[]): MarkdownSection[] {
  /** The first `## ` line outside a fenced block, or -1. */
  const chapterLine = (content: string): number => {
    const lines = content.split("\n");
    let fence: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      const f = lines[i].match(/^[ \t]*(`{3,}|~{3,})/);
      if (f) {
        if (fence === null) fence = f[1][0];
        else if (f[1][0] === fence) fence = null;
        continue;
      }
      if (fence === null && CHAPTER_RE.test(lines[i])) return i;
    }
    return -1;
  };

  const first = sections.findIndex((sec) => sec.columns === undefined && chapterLine(sec.content) >= 0);
  if (first < 0) return sections;

  const out: MarkdownSection[] = [];
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    if (i > first || section.columns !== undefined) { out.push(section); continue; }
    if (i < first) { out.push({ ...section, columns: 1 }); continue; }

    const lines = section.content.split("\n");
    const cut = chapterLine(section.content);
    const front = lines.slice(0, cut).join("\n").trim();
    const body = lines.slice(cut).join("\n").trim();
    if (front) out.push({ ...section, content: front, columns: 1 });
    if (body) out.push({ ...section, content: body });
  }

  return out;
}

/**
 * Drops lines that consist of nothing but an inline `%%…%%` comment, so they
 * cost no vertical space in the PDF. Complements removeEmptyBlocks: it covers
 * the comment-only *paragraph*, while this handles the comment-only *line*
 * inside a paragraph, where Obsidian leaves a `<br>` behind rather than an
 * empty element, a shape no DOM-level pass can recognise.
 *
 * A line is a comment-only line when it begins with `%%` (up to three leading
 * spaces) and closes on the same line with nothing visible after the closing
 * `%%`. That narrow rule is what the #53 reporter hit, and keeping it narrow
 * means anything else, multi-line `%% … %%` blocks, indented deeper, or with
 * text after the closer, plus inline comments between words, renders exactly
 * as before, however Obsidian treats it. The body of a multi-line block is
 * stripped by the renderer anyway, so it needs no handling here.
 *
 * Deliberately a source-level pass: what never reaches the renderer can leave
 * nothing behind. Fenced code is tracked, so a `%%` inside ``` fences is
 * literal text and must survive. (It needs *no* per-line construct tracking:
 * a `%%` opening a fenced block is still a comment open, the close hunt skips
 * fences until the pair ends, and a line inside a fence is protected by the
 * flag set when the fence opened.)
 */
export function stripCommentLines(md: string): string {
  const out: string[] = [];
  let inFence = false;
  let fenceMarker = "";
  for (const line of md.split("\n")) {
    // Obsidian's fence test: up to three leading spaces, 3+ backticks or tildes.
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1];
      } else if (fence[1][0] === fenceMarker[0] && fence[1].length >= fenceMarker.length) {
        inFence = false; // CommonMark close: same char, at least as long.
      }
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    // A comment-only line: opens with `%%`, its comment closes on this same
    // line, and nothing visible follows. Counted via split, not regex: N `%%`
    // occurrences split the line into N+1 segments, and toggling at each `%%`
    // leaves the line's tail outside the comment only when the occurrence count
    // is even, i.e. an odd segment count. The tail must also be blank. So
    // "%%comment%%" (2 occurrences, 3 segments, blank tail) drops; "%%" (a
    // multi-line block's opener) and "%%a%% text %%" (tail ends inside the
    // comment, so "a text" is visible) both stay.
    if (/^ {0,3}%%/.test(line)) {
      const segments = line.split("%%");
      if (segments.length % 2 === 1 && !segments[segments.length - 1].trim()) continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/** True when RTL script chars (Arabic, Hebrew, etc.) exceed 10 % of all
 *  alpha chars, ratio-based so mixed-script notes lean toward the majority. */
const RTL_CHARS   = /[\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/g;
const TOTAL_ALPHA = /[A-Za-z\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/g;
export function isRTLContent(text: string): boolean {
  const rtl   = (text.match(RTL_CHARS)   ?? []).length;
  const total = (text.match(TOTAL_ALPHA) ?? []).length;
  return total > 0 && rtl / total > 0.1;
}

// Rendered-HTML cleanup

// Pre-compiled once. String.replace() and String.matchAll() both reset a
// regex's lastIndex to 0 on each call, so module-level g-flagged constants are safe.
const SLUG_STRIP = /[^\p{L}\p{N}\s-]/gu;
const SLUG_SPACE = /\s+/g;
const SLUG_DASH  = /-+/g;

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(SLUG_STRIP, "")
    .trim()
    .replace(SLUG_SPACE, "-")
    .replace(SLUG_DASH,  "-");
}

// Strips Obsidian-specific artefacts from rendered HTML so the output is
// clean for pagination and export: assigns stable heading IDs for anchor
// links, removes external-link decorators and copy-code buttons, force-expands
// callouts, strips top-level theme <style>/<script> injections while
// preserving styles embedded inside SVGs (mermaid stores its theme CSS there),
// and drops blocks that rendered empty (handled by removeEmptyBlocks below).
function postProcessRenderedHTML(root: HTMLElement): void {
  // Stable, deduplicated IDs so in-page anchor links work across shadow DOMs.
  const seen = new Map<string, number>();
  root.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((el) => {
    const text = el.textContent || "";
    const base = slugifyHeading(text);
    if (!base) return;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    el.id = count === 0 ? base : `${base}-${count}`;
  });

  // The external-link class triggers a ↗ icon via theme CSS, meaningless in print.
  root.querySelectorAll<HTMLAnchorElement>("a").forEach((a) => {
    a.classList.remove("external-link");

    // Rewrite anchor hrefs to match the slugified IDs assigned above,
    // covering both wikilink data-href and standard markdown anchors.
    const target = a.getAttribute("data-href") ?? a.getAttribute("href");
    if (target?.startsWith("#")) {
      a.setAttribute("href", "#" + slugifyHeading(target.slice(1)));
    }
  });

  root.querySelectorAll(".copy-code-button").forEach((el) => el.remove());

  // Force-expand callouts: remove fold controls and collapsed state.
  root.querySelectorAll<HTMLElement>(".callout").forEach((callout) => {
    callout.removeAttribute("data-callout-fold");
    callout.classList.remove("is-collapsed");
    callout.querySelectorAll(".callout-fold").forEach((el) => el.remove());
  });

  // Drop theme-injected top-level <style>/<script> nodes, they can break the
  // export <head> if they contain `</style>`, and are not needed in the PDF.
  // Styles inside <svg> are kept: mermaid embeds its theme CSS directly there.
  root.querySelectorAll("style, script").forEach((el) => {
    if (!el.closest("svg")) el.remove();
  });

  removeEmptyBlocks(root);
}

/**
 * Drops blocks that rendered empty, so the paginator never budgets vertical
 * space for them.
 *
 * Obsidian turns a line that *begins* with a `%%` comment into a block boundary
 * and then strips the comment text, leaving an empty element behind, the stray
 * blank line this exists to remove. Since every `p` carries `margin-bottom`,
 * the gap is a line box *plus* the paragraph spacing, not a hairline.
 *
 * A comment-only line that sits *inside* a paragraph (no blank lines around it)
 * is a different shape: the renderer strips the comment text and leaves an
 * orphaned `<br>` in the surviving paragraph, which no empty-block pass can
 * recognise. That case is handled upstream by stripCommentLines() dropping the
 * line from the source before rendering; this pass is the backstop for the
 * block-level ghost.
 *
 * Obsidian emits no trace of comments in the rendered HTML, so this cannot be
 * comment-specific: it drops any empty element of these kinds. `p` is the case
 * that was reported; the rest are there because each one keeps visible space or
 * chrome once its contents are gone, a `blockquote` keeps its border and
 * background, and `ul`/`ol` keep `padding-inline-start` plus a `margin-bottom`,
 * so emptying only the `li` would leave the gap behind one level up. Fenced and
 * inline code are safe by construction, they render as `pre`/`code`, which
 * always carry children or text.
 *
 * Known limitation: a callout whose only content is a comment survives, because
 * `.callout` is a `div` and so never matches this selector. Handled separately
 * it would mean trusting a DOM shape this repo cannot verify.
 */
export function removeEmptyBlocks(root: HTMLElement): void {
  // `ul`/`ol` only ever match here after every one of their `li` children has
  // already gone, since those are visited first, see the reverse pass below.
  const blocks = root.querySelectorAll("p, li, ul, ol, blockquote");

  // Reverse order, deliberately. querySelectorAll walks in pre-order, so a
  // forward pass would judge <blockquote><p></p></blockquote> while the
  // blockquote still held its <p> child, and leave the empty box behind.
  // Backwards, the inner <p> is removed first and the blockquote then qualifies
  // on the same pass. The NodeList is a static snapshot, so removing as we go is
  // safe.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const el = blocks[i];
    if (!(el.textContent ?? "").trim() && el.children.length === 0) el.remove();
  }
}

// Async post-processor waits

/** Waits for mermaid code blocks to be converted to SVGs by Obsidian's post-processor.
 *  Resolves immediately if already rendered; times out per diagram after 5 s. */
async function waitForMermaidDiagrams(el: HTMLElement): Promise<void> {
  const containers = Array.from(el.querySelectorAll<HTMLElement>(".mermaid"));
  if (containers.length === 0) return;
  const TIMEOUT_MS = 5000;
  await Promise.all(
    containers.map(
      (m) =>
        new Promise<void>((resolve) => {
          if (m.querySelector("svg")) { resolve(); return; }
          const timer = window.setTimeout(() => { obs.disconnect(); resolve(); }, TIMEOUT_MS);
          const obs = new MutationObserver(() => {
            if (m.querySelector("svg")) {
              window.clearTimeout(timer);
              obs.disconnect();
              resolve();
            }
          });
          obs.observe(m, { childList: true, subtree: true });
        }),
    ),
  );
}

/** Waits for MathJax to finish typesetting `.math` spans (native math and
 *  Latex Suite equations share the same renderer).
 *
 *  `MathJax.startup.promise` is awaited first as a cheap early gate, it
 *  resolves once, at MathJax's initial boot, so it proves nothing about
 *  whether this particular render pass is finished. The real wait is a
 *  per-element `mjx-container` observer, followed by
 *  `waitForMathJaxStylesheetStable()`: MathJax's CHTML `adaptiveCSS` mode
 *  writes per-glyph rules to a shared stylesheet incrementally as new
 *  characters are encountered, and DOM insertion of `mjx-container` alone
 *  doesn't guarantee that write has landed yet. Bounded at 8s + 2.5s so a
 *  stuck render can't hang the export indefinitely. */
async function waitForMathRendering(el: HTMLElement): Promise<void> {
  const containers = Array.from(el.querySelectorAll<HTMLElement>(".math"));
  if (containers.length === 0) return;

  const mathJax = (window as unknown as {
    MathJax?: { startup?: { promise?: Promise<unknown> } };
  }).MathJax;
  if (mathJax?.startup?.promise) {
    try { await mathJax.startup.promise; } catch { /* fall through to per-element wait */ }
  }

  const TIMEOUT_MS = 8000;
  await Promise.all(
    containers
      .filter((m) => !m.querySelector("mjx-container"))
      .map(
        (m) =>
          new Promise<void>((resolve) => {
            const timer = window.setTimeout(() => { obs.disconnect(); resolve(); }, TIMEOUT_MS);
            const obs = new MutationObserver(() => {
              if (m.querySelector("mjx-container")) {
                window.clearTimeout(timer);
                obs.disconnect();
                resolve();
              }
            });
            obs.observe(m, { childList: true, subtree: true });
          }),
      ),
  );

  await waitForMathJaxStylesheetStable();
}

// Render pipeline

/** Renders a markdown string to a detached HTML element via Obsidian's
 *  MarkdownRenderer, waiting for Mermaid/MathJax post-processors and web
 *  fonts to finish before returning the cleaned-up result. */
export async function renderMarkdownToEl(
  app: App,
  markdown: string,
  sourcePath: string,
  component: Component,
): Promise<HTMLElement> {
  const temp = createDiv();
  // Attached offscreen so Obsidian's async post-processors (mermaid, math) run in a real
  // DOM context.
  temp.setCssStyles({ position: "fixed", top: "0", left: "-99999px", visibility: "hidden", pointerEvents: "none" });
  activeDocument.body.appendChild(temp);
  try {
    await MarkdownRenderer.render(app, markdown, temp, sourcePath, component);
    // Flushes Obsidian's MathJax render queue, MarkdownRenderer.render()'s own
    // promise can resolve before queued math has actually finished typesetting.
    // Bounded with a race: on a cold Obsidian session (MathJax not yet used
    // anywhere in this window), this has been observed to hang far longer than
    // expected instead of resolving, blocking the whole render indefinitely.
    // waitForMathRendering()/waitForMathJaxStylesheetStable() below are the
    // real, already-bounded correctness check regardless of whether this
    // resolves in time, so there's no harm in giving up on it early.
    const FINISH_RENDER_MATH_TIMEOUT_MS = 3000;
    try {
      let timer: number;
      await Promise.race([
        finishRenderMath().finally(() => window.clearTimeout(timer)),
        new Promise<void>((resolve) => { timer = window.setTimeout(resolve, FINISH_RENDER_MATH_TIMEOUT_MS); }),
      ]);
    } catch (err) {
      console.warn("[md2pdf] finishRenderMath failed:", err);
    }
    await waitForMermaidDiagrams(temp);
    await waitForMathRendering(temp);
    // Wait for MathJax's lazily-loaded @font-face files to arrive before we
    // clone nodes; glyphs in unloaded font ranges render as invisible characters.
    const docFonts = (activeDocument as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (docFonts) {
      try { await docFonts.ready; } catch { /* non-critical */ }
    }
  } finally {
    activeDocument.body.removeChild(temp);
  }
  postProcessRenderedHTML(temp);
  return temp;
}

/** Fires MathJax's one-time cold-start boot and `adaptiveCSS` setup for the
 *  font families most often missing on a session's first real render (bold,
 *  AMS symbols, blackboard-bold, fraktur, calligraphic, sans-serif,
 *  typewriter, vector) as soon as the plugin loads, in the background ,
 *  rather than paying that cost the first time the user actually renders.
 *
 *  Deliberately goes through the same `renderMarkdownToEl` pipeline used for
 *  real renders instead of calling `renderMath()`/`finishRenderMath()`
 *  directly: Obsidian only creates its global `MathJax` object lazily, the
 *  first time something is typeset through its markdown post-processor
 *  pipeline. Calling `renderMath()` directly before that has happened throws
 *  `ReferenceError: MathJax is not defined` instead of triggering the load.
 *
 *  Fire-and-forget: nothing downstream awaits this, and the real render path
 *  still verifies completion correctly on its own regardless of whether this
 *  has finished. */
export async function warmUpMathJax(app: App): Promise<void> {
  const component = new Component();
  component.load();
  try {
    await renderMarkdownToEl(
      app,
      "$\\mathbf{A}+\\mathfrak{A}+\\mathcal{A}+\\mathsf{A}+\\mathtt{A}+\\mathbb{A}+\\aleph+\\vec{v}$",
      "",
      component,
    );
  } catch (err) {
    console.warn("[md2pdf] MathJax warm-up failed (non-fatal):", err);
  } finally {
    component.unload();
  }
}
