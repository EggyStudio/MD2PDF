[Devlog](https://github.com/EggyStudio/MD2PDF/blob/main/DEVLOG.md) [Cheatsheet](https://github.com/EggyStudio/MD2PDF/blob/main/CHEATSHEET.md)

# MD2PDF

![An example note on the left and the page MD2PDF makes of it on the right](.github/assets/readings/2026-12-01-example-and-source.webp)

The example note under `examples/paper.md` on the left and a page of its export on the right, set in two columns with a figure across both, at the settings the plugin starts with.

MD2PDF is an Obsidian plugin that turns a note into a paginated PDF. It lays the pages out itself
rather than handing the markup to a print stylesheet, so it knows where every block lands and can
do the work a paper asks for: number the headings, fill a table of contents with the page each one
is on, run the text in columns that a full-width figure interrupts, keep a figure's caption,
picture and note together, and break the page where the note says to. A panel shows every page as
it will print, and the note itself stays plain Markdown.

It is a fork of [Advanced PDF Export](https://github.com/ShrekBytes/advanced-pdf-export) by
ShrekBytes, which does the groundwork of rendering a note through Obsidian and printing it.

## Installing it

MD2PDF is in Obsidian's [community directory](https://community.obsidian.md/plugins/md-pdf). In
Obsidian, open Settings, then Community plugins, Browse, search for MD2PDF, install it and turn it
on. Its id is `md-pdf`.

To run a build of your own instead, from this repository into a vault:

```bash
npm install
npm run build
MD2PDF_PLUGIN_DIR=<vault>/.obsidian/plugins/md-pdf npm run deploy
```

`npm run deploy` copies `main.js`, `manifest.json` and `styles.css` and leaves a vault's own
`data.json` alone, so settings survive an update.

## Using it

Open a note and run **MD2PDF: Open panel** from the command palette, or pick it from a note's
right-click menu. The panel holds the note's text on the left, the pages in the middle and the page
settings down the right, grouped into the document and the page. A bar over the pages carries the
page it is showing and the scale it is drawn at, as a PDF viewer does. The bar above says
which note is open and how many pages it makes, and carries the buttons that render the preview
again and write the PDF. Everything else is in Settings.

A note needs nothing beyond Markdown. What it may carry, each of it readable in Obsidian:

| In the note | What the export makes of it |
|---|---|
| `## Heading` | A chapter, numbered from its level, with the number in the contents |
| A `table-of-contents` block or `[TOC]` | The contents list, each entry with the page it is on |
| `![Title\|100%](picture.webp)` | A picture across the measure, spanning the columns |
| `![Title\|50%](picture.webp)` | A picture half the measure wide, which fills a column of two |
| `**Figure 3**` down to `*Note.*` | A figure block, held on one page |
| `///` | A page break |
| `/// landscape` or `/// 2col` | A page break, and landscape or two columns from there on |
| `nummerierung:` in the frontmatter | The numbering for this note, `1.1.`, `I.1`, `gliederung` or `keine` |
| `deckblatt:` in the frontmatter | The cover template for this note |

The example under [examples/paper.md](examples/paper.md) carries all of them and is the note the
picture above shows.

## Columns

Text set in columns runs down the first and on into the next, and both columns count as one page.
The title, the abstract and the contents stay in one column, since the columns begin at the first
`## ` heading, which the setting **Start at the first chapter** governs.

A figure marked `|100%` interrupts them. The text fills the columns down to the figure, evened out
so both end at the same height, the figure spans the measure, and the text picks the columns up
underneath it. A figure that no longer fits moves to the next page whole.

The share behind the pipe is a share of the measure rather than of the column, so a note set in one
column and the same note set in two keep their figures at the same size relative to the page.

## Typesetting

The text is justified and hyphenated, as a narrow column needs, and the hyphenation
follows the language in the settings. The style the plugin starts with is monochrome, 10 pt text on
a 1.4 line, no rules under the headings, and the tables and quotes in gray.

Everything above is a setting, and a note's own frontmatter outranks the setting where the two
disagree. The cheatsheet lists them.

## Language

The panel, the messages, the cover templates and the words that reach the PDF, among them the title
of the contents and the patterns that find a figure's caption, are English or German. The setting
**Language** follows Obsidian by default, so the plugin speaks what the app speaks. The settings
page itself stays English, since it is a list of typographic terms that reads worse translated.

A note is written in either language throughout: `cover:` and `deckblatt:`, `numbering:` and
`nummerierung:`, `{{author}}` and `{{autor}}` name the same thing.

## Building and testing

```bash
npm test          # Vitest over every src/*.test.ts
npm run build     # tsc --noEmit, then the esbuild bundle into main.js
```

Both run on Linux, Windows and macOS on every push. The tests need no Obsidian and no window.

## Releasing

A release is a tag that names the version, `0.1.0` rather than `v0.1.0`, which Obsidian's directory
reads as the version it installs. The tag has to agree with `manifest.json`, which the release
workflow checks before it builds, and the release carries `main.js`, `manifest.json` and
`styles.css` as its assets.

## License

GPL-3.0-or-later, the license of the work this is a fork of,
[Advanced PDF Export](https://github.com/ShrekBytes/advanced-pdf-export) by ShrekBytes. The full
text is in [LICENSE](LICENSE). The upstream README, as it stood when this fork started, is kept
under [docs/UPSTREAM-README.md](docs/UPSTREAM-README.md).
