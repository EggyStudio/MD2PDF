"""Builds the README capture: the example note's source beside a page of its export.

Export `examples/paper.md` with the plugin, then run from the repository root:

    python3 -I examples/figures/make-capture.py <exported.pdf> [page]

It needs Pillow and pdftoppm, and writes the WebP the README and the devlog show.
"""
import subprocess, sys, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".github/assets/readings/2026-12-01-example-and-source.webp"
SOURCE = ROOT / "examples/paper.md"
# The note from its title down to the figure the shown page sets, so the source
# beside the page is as tall as it and holds every marker the page shows.
FIRST, LAST = "# Setting a note as a paper", "*Note.* A width of"
DPI, PAD, GAP = 150, 28, 24
INK, MUTED, RULE = (17, 17, 17), (110, 110, 110), (190, 190, 190)


def source_lines() -> list[str]:
    lines = SOURCE.read_text(encoding="utf-8").split("\n")
    start = next(i for i, l in enumerate(lines) if l.startswith(FIRST))
    end = next(i for i, l in enumerate(lines) if l.startswith(LAST))
    out = []
    for line in lines[start:end + 1]:
        # Long paragraphs are shown to their first words, since the capture is
        # about the markers rather than the prose.
        out.append(line if len(line) <= 76 else line[:73].rstrip() + " …")
    return out


def render_source(lines: list[str], height: int) -> Image.Image:
    font = ImageFont.truetype("/usr/share/fonts/liberation-fonts/LiberationMono-Regular.ttf", 19)
    bold = ImageFont.truetype("/usr/share/fonts/liberation-fonts/LiberationMono-Bold.ttf", 19)
    step = 27
    width = PAD * 2 + max(int(font.getlength(l)) for l in lines)
    img = Image.new("RGB", (width, height), "white")
    d = ImageDraw.Draw(img)
    y = PAD
    for line in lines:
        marker = line.lstrip().startswith(("#", "**", "!["))
        d.text((PAD, y), line, font=bold if marker else font, fill=INK if marker else MUTED)
        y += step
    return img


def main() -> None:
    pdf = Path(sys.argv[1]).resolve()
    page = int(sys.argv[2]) if len(sys.argv) > 2 else 5
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["pdftoppm", "-r", str(DPI), "-png", "-f", str(page), "-l", str(page),
                        str(pdf), f"{tmp}/page"], check=True)
        rendered = Image.open(next(Path(tmp).glob("page*.png"))).convert("RGB")
        source = render_source(source_lines(), rendered.height)

        out = Image.new("RGB", (source.width + GAP + rendered.width, rendered.height), "white")
        out.paste(source, (0, 0))
        out.paste(rendered, (source.width + GAP, 0))
        d = ImageDraw.Draw(out)
        d.line([(source.width + GAP // 2, 0), (source.width + GAP // 2, out.height)], fill=RULE, width=2)
        d.rectangle([source.width + GAP, 0, out.width - 1, out.height - 1], outline=RULE, width=2)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        out.save(OUT, quality=88, method=6)
    print("wrote", OUT, out.size)


main()
