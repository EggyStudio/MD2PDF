# MD2PDF devlog

What landed in MD2PDF, by day and newest first, with the pictures taken on the way, which the
repository keeps under `.github/assets/readings` as WebP files named by their day, each with a line
in that folder's `captions.md`. The days before this repository existed are the fork's own history
under its first name.

## 2026-12-02

MD2PDF is listed in Obsidian's community directory, under the id `md-pdf`.

## 2026-12-01

The plugin was read through again after 1.0.5. A centered header or footer text no longer drops the
page number beside it, since a bar now keeps its three slots whatever they hold. An export after an
edit in the panel lays the pages out again instead of printing the layout from before the edit, and
a render that a newer one has overtaken stops before it draws. A section with a figure across both
columns is laid out at column width, so a table cut inside a row there takes the widths of its own
column. A `///` or a `#` line inside fenced code is code and breaks no page, an indented fence
included. Every notice the plugin shows speaks the interface language, a failed save or print says
what failed instead of asking for the desktop app, and the export button frees itself on every way
out. A test now holds the files to the style rules a machine can check, the width of a comment line
and the marks the rules bar.

Version 1.0.5 answers the directory's review. A picture's width goes through Obsidian's own helper
rather than into the element's style, the interface language comes from Obsidian rather than the
browser's storage, elements are built with Obsidian's helpers, the manifest points at the account
instead of this repository, and a release attests where its files were built. The name stays in
capitals, which the review notes and which is what it is called.

Version 1.0.3 carries the id `md-pdf`.

Version 1.0.2 carried the id `mdpdf`, the directory holding an entry for `md-to-pdf` already, which belongs to another plugin.

Version 1.0.1 carried the id `md-to-pdf`. Obsidian's manifest rules allow a plugin's id only
lowercase letters and hyphens, which the digit in the one before it broke, and the directory turned
the submission away for it. The name stays MD2PDF, where a digit is allowed.

Version 1.0.0, the first release under this name, carrying everything below.

## 2026-12-01

![](.github/assets/readings/2026-12-01-example-and-source.webp)
The example note under `examples/paper.md` on the left and a page of its export on the right, set
in two columns with a figure across both, at the settings the plugin starts with.

The fork took the name MD2PDF, the plugin's id with it, and the repository took the documents the
other repositories keep, a README that opens with a capture of its own output, a cheatsheet of
every command, marker and setting, this devlog, the rules under `.github`, and a build workflow
that type checks and tests on Linux, Windows and macOS.

The layout learned what a paper needs of columns. The columns now begin at the first chapter, so a
title, an abstract and a contents list stay in one column over the full measure. A picture may give
its width as a share of the measure rather than a count of pixels, and a share of 100 percent makes
it a band: the text fills the columns down to it, evened out so both end at the same height, the
band spans the measure, and the text picks the columns up underneath it. The text is justified and
hyphenated, and the style the plugin starts with is monochrome, with no rules under the headings.

The plugin learned to speak. English and German for the panel, the messages, the cover templates and
the words that reach the PDF, with a setting that follows Obsidian unless it is told otherwise. A
note may write its frontmatter and its placeholders in either language, since each key has its
counterpart. The covers that ship with it are a plain title page and a report's front sheet, whose
rows a note fills as far as it says anything; a cover cut to one school or one trade belongs in the
vault's own template folder.

The cover's fields are filled in a window of their own, named rows rather than the lines the
setting holds, opened from the settings page and from the sidebar, where the button shows while a
cover is chosen. The buttons over the text write a page break, a contents block and a switch to one
or two columns.

The panel was taken apart. The bar across the top carries the note's name, its page count and the
buttons that render and export, with no glyphs on them. The settings that make the page, the style,
the cover, the heading numbers, the size, the orientation, the columns and the zoom, stand in a
sidebar beside the preview, each under its own name and grouped into the document and the page. Over
the pages themselves stands the bar a PDF viewer has, the page in view with a step to either side
and the scale with a step either way and a fit to the width. The two buttons that
write into the text moved to the text they write into.
