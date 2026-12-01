# Setting a note as a paper

**An example note that uses every marker MD2PDF reads**

This note is the example the README shows. It carries a title block, an abstract, the three contents lists, numbered chapters, a figure that stands in one column and one that spans the page, a table, a formula and a callout, so an export of it shows at once what the plugin does with a note. Nothing in it is set by hand, since the chapter numbers, the page numbers in the contents and the column breaks are the export's own work.

**Abstract**
A note reaches the plugin as plain Markdown. What turns it into a paper is the panel's settings and a handful of markers the note itself carries, among them a width in percent behind a picture's link, a `///` where a page is to break, and a contents block the export fills with page numbers. There are few of them. The markers stay readable in Obsidian, so a note that is set as a paper is still a note.

This example runs through them in the order a paper uses them, from the title block to the list of sources, and says beside each what the export makes of it.

[TOC]

# Figures

Figure 1: A page in two columns with a figure across both (own work)  
Figure 2: The width marker in a picture's link (own work)  

# Tables

Table 1: What a note can say to the export  

## Introduction

### What this is

A paper is a note with an order to it. The order is the same in most of them, a title, an abstract, numbered chapters, figures with captions and a list of sources, and the work of setting it is the same every time. The plugin does that work from the note as it stands.

*What does a note have to carry for its export to read as a paper, and what does the export add by itself?*

### How to read it

Each chapter below shows one marker and says what the export makes of it. The headings carry no numbers in the source. The numbers in the contents and in the headings are the export's, and so are the page numbers beside each entry.

## Headings and contents

Headings are written plain, as `## Introduction`, with no number typed in front. The export numbers them from their level, writes the same numbers into the contents list and fills in the page each one lands on once the pages are known.

A note that already carries typed numbers loses them, so a note written before the setting was turned on sets the same way as one written after it.

## Figures

A figure is a caption line, a picture and a note under it. The three stay together on one page, and the width behind the picture's link says how much of the measure the picture takes.

**Figure 1**
*A page in two columns with a figure across both*

![Figure 1: A page in two columns with a figure across both|100%](figures/columns-and-band.webp)

*Note.* A width of `100%` is the full measure. In a page of two columns the text fills the columns down to the figure, the figure spans them, and the text picks the columns up underneath it.

A width under 100 percent keeps the picture inside its column. The share always refers to the width of the text on the page, so the same note sets the same way in one column and in two.

**Figure 2**
*The width marker in a picture's link*

![Figure 2: The width marker in a picture's link|60%](figures/width-marker.webp)

*Note.* The marker sits in the alt text, where Obsidian leaves it alone, so the note still reads in the app.

## Tables, formulas and callouts

A table is written as Markdown and set with the document's own borders.

**Table 1**
*What a note can say to the export*

| Marker | What the export makes of it |
|---|---|
| `## Heading` | A numbered chapter, with its number in the contents |
| `[TOC]` | The contents list, with the page each entry is on |
| `\|100%` | A picture across the measure, spanning the columns |
| `///` | A page break here |
| `/// landscape` | A page break, and landscape from here on |

A formula set on its own line is laid out by Obsidian and kept whole by the export.

$$v_c = \pi \cdot d \cdot n$$

A callout keeps its kind and its title.

> [!important] Keep in mind
> A figure wider than the measure is reported as an overflow rather than cut off.

## Sources

A list of sources is a chapter like any other. Its entries are paragraphs, and the document style sets them with a hanging indent where the heading says References or Literaturverzeichnis.

## References

Obsidian. (2026). *Developer documentation*. https://docs.obsidian.md

ShrekBytes. (2026). *Advanced PDF Export* [Obsidian plugin]. https://github.com/ShrekBytes/advanced-pdf-export
