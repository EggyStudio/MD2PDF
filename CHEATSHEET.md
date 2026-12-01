# MD2PDF cheatsheet

Every command, marker and setting a line, in the order a note meets them, for finding one by name.
What each of them does is in the [README](README.md), and the example note under
`examples/paper.md` carries the markers in a working document.

## Commands

| Command | Does |
|---|---|
| MD2PDF: Open panel | Opens the panel against the active note, or empty where there is none |
| MD2PDF: Copy built-in cover templates into the vault | Writes the templates into the template folder so they can be edited |
| MD2PDF: Remove typed heading numbers from current note | Strikes numbers typed into headings, which the export writes itself |
| MD2PDF: Remove typed heading numbers from all notes | The same over every note in the vault |

## In the panel

| Where | Control | Does |
|---|---|---|
| Top bar | Render | Lays the pages out again, as Ctrl+Enter does from the text |
| Top bar | Export PDF | Writes the PDF, and the arrow beside it prints instead |
| Top bar | Settings | Opens the plugin's settings |
| Over the text | Page break, Contents, 1 column, 2 columns | Writes `///`, `[TOC]`, `/// 1col` or `/// 2col` at the cursor |
| Sidebar, Document | Cover fields | The values every cover starts from, as named fields |
| Sidebar, Document | Style | Applies a style preset wholesale |
| Sidebar, Document | Cover | The cover template for this export |
| Sidebar, Document | Heading numbers | The numbering, or Off |
| Sidebar, Page | Size | The page, with width and height in mm where it is Custom |
| Sidebar, Page | Orientation | Portrait or landscape |
| Sidebar, Page | Columns | Columns per page |
| Viewer bar | ◂ ▸ and the page field | Scrolls the preview to a page |
| Viewer bar | − + | The scale the preview is drawn at, which the PDF ignores |
| Viewer bar | Fit | A page as wide as the preview |

## In the note

| Marker | Does |
|---|---|
| `## Heading` | A chapter, numbered by the export from its level |
| A `table-of-contents` block | The contents list where the block stands |
| `[TOC]` | The same, on a line of its own |
| `![Title\|100%](picture.webp)` | A picture across the measure, spanning the columns |
| `![Title\|50%](picture.webp)` | A picture at half the measure, which fills a column of two |
| `![Title\|340](picture.webp)` | A picture 340 px wide, as Obsidian reads it |
| `**Figure 3**`, `*Title*`, picture, `*Note.*` | A figure block, held on one page |
| `**Table 2**`, `*Title*`, table, `*Note.*` | A table block, held the same way |
| `///` | A page break, on a line of its own outside fenced code |
| `/// landscape`, `/// portrait` | A page break, and that orientation from there on |
| `/// 2col`, `/// 1col` | A page break, and that many columns from there on |
| `/// landscape 3col` | Both at once |
| `nummerierung: 1.1.` | The numbering for this note, also `I.1`, `gliederung`, `keine` |
| `deckblatt: <name>` | The cover template for this note, `keins` for none |

## Settings

| Group | Holds |
|---|---|
| Language | English, German, or whatever Obsidian speaks |
| Style Preset | The presets, and saving the current style as one |
| Page | Size, custom width and height, orientation |
| Margin & Frame | The four margins in mm, and a frame with its color, thickness, margin and style |
| Typography | Font family and size, justified text, hyphenation language, code font, line height, paragraph spacing, heading scale |
| Columns | Columns per page, gap in mm, a line between them, and whether the columns begin at the first chapter |
| Page flow | Keeping figures together with their caption and note patterns, and keeping a heading with the block after it |
| Heading numbering | Whether to number, the style or a custom pattern, the level to start at, striking typed numbers, and showing the numbers in Obsidian |
| Table of contents | Inserting one automatically, its title, the levels it covers, its leaders, a page break after it, and the live list in Obsidian |
| Header, Footer | Text, alignment, size, height, color, border, image, and for the footer the page numbers with their position, format and start |
| Cover page | The default template, the template folder, whether the cover counts as a page, and the default placeholder values |
| Colors | Accent, body, bold, heading, blockquote, table and code colors, the code theme, and the callout palette |
| Images | Corner radius and the maximum height of a picture |
| Background | A page background color or image, with its fit, scope and opacity |
| Output | Whether the save prompt is pre-filled from the note |
| Behaviour | What happens after an export, and the release notes |

## Repository

| Command | Does |
|---|---|
| `npm test` | Vitest over every `src/*.test.ts` |
| `npm run build` | `tsc --noEmit`, then the esbuild bundle into `main.js` |
| `npm run dev` | esbuild in watch mode |
| `npm run deploy` | Build, then copy `main.js`, `manifest.json` and `styles.css` into a vault |
| `build/version.sh` | The version, `build/version.txt` plus the commits since it last changed |
| `git tag 0.1.0 && git push --tags` | Builds and publishes a release with the three files a vault needs |
