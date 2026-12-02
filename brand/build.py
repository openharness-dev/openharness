#!/usr/bin/env python3
"""Generate every OpenHarness icon from the logo geometry.

Sources: brand/openharness-logo-dark.svg (black tile, white mark) and
brand/openharness-logo-light.svg (white tile, black mark). The mark is six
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


def main():
    vx, vy, vw, vh = VB
    # Adaptive favicon: dark tile on light browser chrome, light tile on dark.
    icon_svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vx:g} {vy:g} {vw:g} {vh:g}">'
        "<style>rect{fill:#0b0b0b}path{fill:#fff}"
        "@media (prefers-color-scheme:dark){rect{fill:#fff}path{fill:#0b0b0b}}</style>"
        f'<rect x="{vx:g}" y="{vy:g}" width="{vw:g}" height="{vh:g}"/><path d="{inline_path()}"/></svg>\n'
    )
    for dest in ("apps/web/src/app/icon.svg", "web/icon.svg"):
        (ROOT / dest).write_text(icon_svg)
    for web in ("web", "apps/web/src/app"):
        render(48).save(ROOT / web / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)])
    render(180).save(ROOT / "apps/web/src/app/apple-icon.png")
    render(180).save(ROOT / "web/apple-touch-icon.png")
    render(512).save(ROOT / "web/icon-512.png")

    # Link-preview image: swap the 40x40 mark in the top-left corner.
    for og in ("web/og.png", "apps/web/public/og.png"):
        im = Image.open(ROOT / og).convert("RGB")
        im.paste(render(40).convert("RGB"), (72, 60))
        im.quantize(colors=256, dither=Image.Dither.NONE).save(ROOT / og, optimize=True)

    print("inline path:", inline_path())


if __name__ == "__main__":
    main()
