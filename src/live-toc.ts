// Live table of contents inside Obsidian (MD2PDF).
//
// Renders ```table-of-contents blocks in reading view and live preview as a
// linked list of the note's headings that follows every edit, the same block
// the Automatic Table Of Contents plugin uses. In the PDF the block becomes
// the paginated TOC with page numbers instead (toc.ts).

import { App, Component, MarkdownRenderChild, MarkdownRenderer, TFile } from "obsidian";
import { LiveTocDefaults, TocBlockOptions, liveTocMarkdown, parseTocBlockOptions } from "./toc";
import { LiveNumberingHost, numbersFromCache } from "./live-numbering";

class LiveToc extends MarkdownRenderChild {
  private renderComp: Component | null = null;
  private last = "";

  constructor(
    private app: App,
    container: HTMLElement,
    private sourcePath: string,
    private options: TocBlockOptions,
    private defaults: () => LiveTocDefaults,
    private host: LiveNumberingHost,
  ) {
    super(container);
  }

  onload() {
    this.render();
    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      if (file.path === this.sourcePath) this.render();
    }));
  }

  onunload() {
    this.renderComp?.unload();
  }

  private render() {
    const file = this.app.vault.getAbstractFileByPath(this.sourcePath);
    const headings = file instanceof TFile ? this.app.metadataCache.getFileCache(file)?.headings ?? [] : [];
    const numbers = numbersFromCache(this.host, file instanceof TFile ? file : null);
    const md = liveTocMarkdown(headings, this.options, this.defaults(), numbers);
    if (md === this.last) return;
    this.last = md;
    this.renderComp?.unload();
    this.renderComp = new Component();
    this.renderComp.load();
    this.containerEl.empty();
    this.containerEl.addClass("md2pdf-live-toc");
    void MarkdownRenderer.render(this.app, md, this.containerEl, this.sourcePath, this.renderComp);
  }
}

/** The code block handler for `table-of-contents`. */
export function liveTocProcessor(host: LiveNumberingHost, defaults: () => LiveTocDefaults) {
  return (source: string, el: HTMLElement, ctx: { sourcePath: string; addChild(c: MarkdownRenderChild): void }) => {
    ctx.addChild(new LiveToc(host.app, el, ctx.sourcePath, parseTocBlockOptions(source.split("\n")), defaults, host));
  };
}
