#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["Pillow", "numpy"]
# ///
"""
Renders each map photo as a color LED wall for the Digital style: one round
lamp per cell in the cell's own color, on black, with a soft glow. Runs
locally, no model. Writes ~/eklhad-takeout/styled/digital/<photo>.png, which
scripts/style_publish.py then uploads like the painted styles.

Usage:
    uv run scripts/style_led.py
"""

import io
import json
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

PHOTOS_JSON = Path(__file__).parent / "../web/data/locationPhotos.json"
OUT = Path.home() / "eklhad-takeout/styled"


def source(stem, url):
    p = OUT / "_source" / f"{stem}.jpg"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(urllib.request.urlopen(url, timeout=120).read()))).convert("RGB")
        im.thumbnail((1280, 1280))
        im.save(p, quality=92)
    return Image.open(p).convert("RGB")


def led(im, step=7, k=3):
    W = 1024
    H = round(W * im.height / im.width)
    cells = ImageOps.autocontrast(im, cutoff=1).resize((W // step, H // step), Image.BOX)
    a = np.asarray(cells, float)
    lum = a.mean(axis=2) / 255
    out = Image.new("RGB", (W * k, H * k), (6, 8, 12))
    d = ImageDraw.Draw(out)
    for y in range(cells.height):
        for x in range(cells.width):
            v = lum[y, x]
            # Bright lamps are dimmed so skies and snow keep their color instead of blowing out
            c = a[y, x] * (1 - 0.3 * max(0, v - 0.6) / 0.4)
            c = c.mean() + (c - c.mean()) * 1.35  # a little extra saturation, like real LEDs
            lit = tuple(int(np.clip(ch * 1.15 + 10, 0, 240)) for ch in c)
            r = step * k * 0.5 * (0.3 + 0.55 * v ** 0.7)
            cx, cy = (x + 0.5) * step * k, (y + 0.5) * step * k
            d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=lit)
    out = out.resize((W, H), Image.LANCZOS)
    return ImageChops.screen(out, out.filter(ImageFilter.GaussianBlur(5)).point(lambda p: p * 0.45))


def main():
    (OUT / "digital").mkdir(parents=True, exist_ok=True)
    stems = {Path(e["url"]).stem: e["url"] for e in json.loads(PHOTOS_JSON.read_text()).values()}
    made = 0
    for stem, url in sorted(stems.items()):
        out = OUT / "digital" / f"{stem}.png"
        if not out.exists():
            led(source(stem, url)).save(out)
            made += 1
            print(".", end="", flush=True)
    print(f"\n{made} rendered, {len(stems)} photos")


if __name__ == "__main__":
    main()
