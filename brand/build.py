#!/usr/bin/env python3
"""Generate every OpenHarness icon from the logo geometry.

Sources: brand/openharness-logo-dark.svg (black tile, white mark) and
brand/openharness-logo-light.svg (white tile, black mark). Generates the
transparent mark (brand/openharness-mark*.svg), favicons, app icons and the
mark in the link-preview image. The mark is six
copies of one quadrilateral, rotated in 60 degree steps around a centre.
Run from the repo root:  python3 brand/build.py   (needs Pillow)
"""
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "brand" / "openharness-logo-dark.svg"

svg = SRC.read_text()
VB = [float(v) for v in re.search(r'viewBox="([^"]+)"', svg).group(1).split()]  # x y w h
BLADE = [tuple(map(float, p.split(","))) for p in re.search(r'points="([^"]+)"', svg).group(1).split()]
CX, CY = map(float, re.search(r"rotate\(0 ([\d.]+) ([\d.]+)\)", svg).groups())

BLACK, WHITE = (11, 11, 11), (255, 255, 255)


def blades():
    """The six blades in source coordinates (SVG rotate: clockwise, y down)."""
    out = []
    for k in range(6):
        a = math.radians(60 * k)
        c, s = math.cos(a), math.sin(a)
        out.append([(CX + (x - CX) * c - (y - CY) * s, CY + (x - CX) * s + (y - CY) * c) for x, y in BLADE])
    return out


def render(size, tile=BLACK, mark=WHITE, ss=8):
    """Square icon: tile fills the square; the mark keeps the source's scale and centre."""
    big = size * ss
    im = Image.new("RGB", (big, big), tile)
    d = ImageDraw.Draw(im)
    vx, vy, vw, vh = VB
    scale = big / max(vw, vh)
    ox = big / 2 - (vx + vw / 2) * scale
    oy = big / 2 - (vy + vh / 2) * scale
    for poly in blades():
        d.polygon([(ox + x * scale, oy + y * scale) for x, y in poly], fill=mark)
    return im.resize((size, size), Image.LANCZOS).convert("RGBA")


def inline_path():
    """One SVG path with all six blades, for inline brand marks."""
    return " ".join(
        "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in poly) + "Z" for poly in blades()
    )


def mark_box(pad=6.0):
    """Tight viewBox around the six blades (the transparent mark), squared."""
    pts = [p for poly in blades() for p in poly]
    x0, x1 = min(x for x, _ in pts), max(x for x, _ in pts)
    y0, y1 = min(y for _, y in pts), max(y for _, y in pts)
    side = max(x1 - x0, y1 - y0) + 2 * pad
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    return (round(cx - side / 2, 1), round(cy - side / 2, 1), round(side, 1), round(side, 1))


def render_mark(size, color=BLACK, ss=8):
    """The transparent mark: blades only, on a transparent square."""
    big = size * ss
    im = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    bx, by, bw, _ = mark_box()
    scale = big / bw
    for poly in blades():
        d.polygon([((x - bx) * scale, (y - by) * scale) for x, y in poly], fill=color + (255,))
    return im.resize((size, size), Image.LANCZOS)


def main():
    vx, vy, vw, vh = VB
    bx, by, bw, bh = mark_box()
    box = f"{bx:g} {by:g} {bw:g} {bh:g}"
    # Transparent mark, for light and dark backgrounds alike.
    (ROOT / "brand/openharness-mark.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}"><path fill="#0b0b0b" d="{inline_path()}"/></svg>\n'
    )
    (ROOT / "brand/openharness-mark-white.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}"><path fill="#ffffff" d="{inline_path()}"/></svg>\n'
    )
    # Adaptive favicon: the transparent mark, black on light browser chrome
    # and white on dark.
    icon_svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}">'
        "<style>path{fill:#0b0b0b}@media (prefers-color-scheme:dark){path{fill:#fff}}</style>"
        f'<path d="{inline_path()}"/></svg>\n'
    )
    for dest in ("apps/web/src/app/icon.svg", "web/icon.svg"):
        (ROOT / dest).write_text(icon_svg)
    # Raster icons stay on a solid tile: .ico and home-screen icons need an
    # opaque square to read on any background.
    for web in ("web", "apps/web/src/app"):
        render(48).save(ROOT / web / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    render(180).save(ROOT / "apps/web/src/app/apple-icon.png")
    render(180).save(ROOT / "web/apple-touch-icon.png")
    render(512).save(ROOT / "web/icon-512.png")

    # Link-preview image: the transparent mark in the 40x40 slot at (72, 60),
    # drawn over the page background (each row copied from just right of the
    # slot, which keeps the grid's horizontal hairlines).
    for og in ("web/og.png", "apps/web/public/og.png"):
        im = Image.open(ROOT / og).convert("RGB")
        px = im.load()
        for y in range(60, 100):
            c = px[116, y]
            for x in range(72, 112):
                px[x, y] = c
        mark = render_mark(40)
        im.paste(mark, (72, 60), mark)
        im.quantize(colors=256, dither=Image.Dither.NONE).save(ROOT / og, optimize=True)

    print("mark viewBox:", box)
    print("inline path:", inline_path())


if __name__ == "__main__":
    main()
