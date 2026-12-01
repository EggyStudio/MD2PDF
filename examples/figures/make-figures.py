"""Draws the two schematics the example note shows.

Run with the repository root as the working directory:

    python3 -I examples/figures/make-figures.py

It needs matplotlib and Pillow, and writes WebP beside itself.
"""
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle
from pathlib import Path

HERE = Path(__file__).resolve().parent
INK, LINE, FILL = "#111111", "#999999", "#eeeeee"
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 8.5, "text.color": INK})


def page(ax, x, y, w, h):
    ax.add_patch(Rectangle((x, y), w, h, fc="white", ec=LINE, lw=0.8))


def block(ax, x, y, w, h, fc=FILL, label=None, ec=LINE):
    ax.add_patch(Rectangle((x, y), w, h, fc=fc, ec=ec, lw=0.6))
    if label:
        ax.text(x + w / 2, y + h / 2, label, ha="center", va="center", fontsize=8)


def lines(ax, x, y, w, h, rows=6):
    """Text standing in for itself, a run of thin gray rules."""
    step = h / rows
    for i in range(rows):
        yy = y + h - (i + 0.5) * step
        end = w * (0.72 if i == rows - 1 else 1.0)
        ax.plot([x, x + end], [yy, yy], color=LINE, lw=1.1, solid_capstyle="butt")


def columns_and_band():
    fig, ax = plt.subplots(figsize=(5.2, 3.6))
    ax.set_xlim(0, 100); ax.set_ylim(0, 78); ax.axis("off")
    page(ax, 4, 8, 92, 64)
    left = 10
    colw, gap = 36, 8
    # Text above the band, both columns ending at the same height.
    lines(ax, left, 48, colw, 12, 5)
    lines(ax, left + colw + gap, 48, colw, 12, 5)
    # The band across the measure.
    block(ax, left, 31, colw * 2 + gap, 13, label="A figure across the measure")
    # Text under it.
    lines(ax, left, 13, colw, 14, 6)
    lines(ax, left + colw + gap, 13, colw, 14, 6)
    ax.annotate("", xy=(left, 64), xytext=(left + colw, 64),
                arrowprops=dict(arrowstyle="<->", color=INK, lw=0.8))
    ax.text(left + colw / 2, 65.4, "column", ha="center", fontsize=8)
    ax.annotate("", xy=(left, 4.6), xytext=(left + colw * 2 + gap, 4.6),
                arrowprops=dict(arrowstyle="<->", color=INK, lw=0.8))
    ax.text(left + colw + gap / 2, 1.2, "measure, the full width of the text",
            ha="center", va="bottom", fontsize=8)
    fig.savefig(HERE / "columns-and-band.webp", dpi=220, bbox_inches="tight", pad_inches=0.04)


def width_marker():
    fig, ax = plt.subplots(figsize=(5.2, 2.6))
    ax.set_xlim(0, 100); ax.set_ylim(0, 50); ax.axis("off")
    measure_x, measure_w = 8, 84
    ax.annotate("", xy=(measure_x, 45), xytext=(measure_x + measure_w, 45),
                arrowprops=dict(arrowstyle="<->", color=INK, lw=0.8))
    ax.text(measure_x + measure_w / 2, 46.5, "measure", ha="center", fontsize=8)
    for i, (share, label) in enumerate([(1.0, "|100%"), (0.6, "|60%"), (0.3, "|30%")]):
        y = 31 - i * 13
        block(ax, measure_x, y, measure_w * share, 9)
        ax.text(measure_x + measure_w * share + 2, y + 4.5, label, va="center",
                fontsize=8.5, family="DejaVu Sans Mono")
    ax.text(measure_x, 2, "In two columns a share of half the measure or more fills the column.",
            fontsize=8, color=INK)
    fig.savefig(HERE / "width-marker.webp", dpi=220, bbox_inches="tight", pad_inches=0.04)


columns_and_band()
width_marker()
print("wrote", HERE / "columns-and-band.webp", "and", HERE / "width-marker.webp")
