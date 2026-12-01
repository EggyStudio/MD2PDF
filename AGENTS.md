# MD2PDF

MD2PDF is an Obsidian plugin that turns a note into a paginated PDF through the desktop app's own
print pipeline. It lays the text out itself rather than handing the markup to a print stylesheet, so
it can number headings, fill a table of contents with the page each heading lands on, run a page in
columns that a full-width figure interrupts, and keep a figure's caption, picture and note together
on one page. It is a fork of Advanced PDF Export by ShrekBytes and carries that work's GPL-3.0
license.

## Documents

| File | Holds |
|---|---|
| [README.md](README.md) | What the plugin is, what a note can say to it, and how it is built and installed |
| [CHEATSHEET.md](CHEATSHEET.md) | Every command, note marker and setting a line, for finding one by name |
| [DEVLOG.md](DEVLOG.md) | What landed by day, newest first, with the pictures `.github/assets/readings` keeps |
| [.github/STYLE.md](.github/STYLE.md) | Rules for every comment, message and Markdown file |
| [.github/COMMITS.md](.github/COMMITS.md) | How and when work is committed |
| [.github/NORM.md](.github/NORM.md) | The numbered rules this repository keeps, each with what checks it |
| [CONTEXT.md](CONTEXT.md) | The words the panel and its parts are called by, so the interface and the prose agree |

## Building and testing

```bash
npm install
npm test          # Vitest over every src/*.test.ts
npm run build     # tsc --noEmit, then the esbuild bundle into main.js
npm run deploy    # build, then copy main.js, manifest.json and styles.css into a vault
```

`npm test` and `npm run build` both have to pass before a change counts as done, and the build
workflow runs them on Linux, Windows and macOS on every push (NORM.md, N 6.1 and N 6.2). The tests
need no Obsidian and no window. `npm run deploy` reads its target from `MD2PDF_PLUGIN_DIR` or from
`deploy.local.json`, which git ignores, and leaves the vault's `data.json` alone.

## Where things are

| Path | Holds |
|---|---|
| `src` | The sources, flat, each `*.test.ts` beside the file it covers |
| `main.js` | The bundle esbuild writes, a build artifact that is tracked because the release commits the build it publishes, never edited by hand |
| `styles.css` | The panel's own styles, which the document styles in `src/css-builder.ts` do not cover |
| `build` | The version, `version.txt`'s major and minor set by hand and `version.sh`, which prints it with the patch counted from the history |
| `scripts` | What runs outside the bundle, `deploy.mjs` and the release helpers |
| `.github` | The rule documents above, the build workflow and the pictures the README and the devlog show |
| `docs` | Longer notes that no rule document covers, among them the upstream README this fork started from |

The pieces of the export are one file each. `markdown.ts` reads the note and cuts it into sections,
`numbering.ts` numbers the headings, `toc.ts` builds the table of contents and fills in its page
numbers, `figures.ts` groups a figure's parts, `widths.ts` reads a picture's width, `paginator.ts`
breaks the laid-out nodes into pages and columns, `css-builder.ts` writes the document's styles, and
`export-modal.ts` holds the panel and drives the rest.

## Conventions

- Comments explain **why**, in prose. Match the surrounding density rather than trimming them.
- Every exported function carries a doc comment that says what it is for, and a longer one where
  there is reasoning or a trap to record.
- Prose in this repository follows [.github/STYLE.md](.github/STYLE.md), which governs comments,
  messages and Markdown. Read it before writing any of them.
- Logic that a test can reach stays free of imports from `obsidian`, which ships types alone and has
  no runtime entry point. Where a test cannot avoid the import, `vitest.config.ts` aliases it to
  `src/__mocks__/obsidian.ts`, and that stub carries only what the module under test calls.
- A test that needs a DOM asks for one per file with a `// @vitest-environment happy-dom` docblock.
  The default environment is `node`, which is right for the string tests.
- `main.js` is generated. A change goes into `src` and reaches the bundle through `npm run build`.
- Each finished batch of work is committed on `main` with the message form
  [.github/COMMITS.md](.github/COMMITS.md) gives, after the previous build run has ended.
- Every picture made for the README or the devlog goes into `.github/assets/readings/` as WebP named
  by its day, with a line in that folder's `captions.md` (N 4.8 and N 4.10).
