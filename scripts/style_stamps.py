#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["Pillow", "pillow-heif", "numpy", "google-cloud-storage"]
# ///
"""
Restyles each place's stamp for the home page's styles; the photos stay as
they were taken. Impressionist and Surrealist repaint the stamp with the local
FLUX.2 edit model (the one that drew the stamps, about 30 s each, no cost).
Digital turns it into a color LED sign. Reads the stamp art from the private
archive (stamps/<run>/<photo>_stamp.png) and writes
~/eklhad-takeout/styled/stamps/<style>/<photo>.png. Resumable.
scripts/style_publish.py then builds the posters and badges from them.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.gcp/eklhad-web-packer.json \
        uv run scripts/style_stamps.py [--styles digital] [--only san_francisco_2025_08_21]
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

PHOTOS_JSON = Path(__file__).parent / "../web/data/locationPhotos.json"
OUT = Path.home() / "eklhad-takeout/styled"
MFLUX = Path.home() / ".local/bin/mflux-generate-flux2-edit"
KEEP = " Keep the same subject, shapes and composition. Lots of blank paper around it. No letters, no border, no people."
PROMPTS = {
    "impressionist": "Repaint this small stamp as a tiny 1870s French Impressionist oil sketch on warm off-white paper:"
                     " short visible brush dabs, soft broken color, a low warm light." + KEEP,
    "surrealist": "Repaint this small stamp as a tiny 1930s Surrealist oil painting on warm off-white paper: a quiet dream"
                  " of the same scene, every mountain, lake, building and object from the original kept solid and still,"
                  " long late-afternoon shadows, a still teal sky with one small floating cloud, a palette of sand, teal"
                  " and rust. Nothing melts or bends." + KEEP,
}
STYLES = ("digital", *PROMPTS)


def led(im, step=6, k=3):
    """A color LED sign: one round lamp per cell in the cell's own color, on black, with a soft glow."""
    W = 768
    H = round(W * im.height / im.width)
    cells = ImageOps.autocontrast(im, cutoff=1).resize((W // step, H // step), Image.BOX)
    a = np.asarray(cells, float)
    lum = a.mean(axis=2) / 255
    out = Image.new("RGB", (W * k, H * k), (6, 8, 12))
    d = ImageDraw.Draw(out)
    for y in range(cells.height):
        for x in range(cells.width):
            v = lum[y, x]
            if a[y, x].min() > 205:  # blank paper and pale washes: an unlit lamp
                r = step * k * 0.5 * 0.3
                cx, cy = (x + 0.5) * step * k, (y + 0.5) * step * k
                d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(24, 27, 34))
                continue
            # Bright lamps are dimmed so pale skies keep some color instead of blowing out
            c = a[y, x] * (1 - 0.3 * max(0, v - 0.6) / 0.4)
            c = c.mean() + (c - c.mean()) * 1.35
            lit = tuple(int(np.clip(ch * 1.15 + 10, 0, 240)) for ch in c)
            r = step * k * 0.5 * (0.3 + 0.55 * v ** 0.7)
            cx, cy = (x + 0.5) * step * k, (y + 0.5) * step * k
            d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=lit)
    out = out.resize((W, H), Image.LANCZOS)
    return ImageChops.screen(out, out.filter(ImageFilter.GaussianBlur(4)).point(lambda p: p * 0.45))


def trim(ink):
    """Crop to the span holding the middle 98% of the ink, so stray specks the model adds can't shrink the stamp."""
    dark = np.asarray(ink).min(axis=2) < 215
    if dark.sum() < 50:
        return ink

    def span(counts):
        cum = np.cumsum(counts) / counts.sum()
        return int(np.searchsorted(cum, 0.01)), int(np.searchsorted(cum, 0.99)) + 1
    left, right = span(dark.sum(axis=0))
    top, bottom = span(dark.sum(axis=1))
    pad = round(max(right - left, bottom - top) * 0.04)
    return ink.crop((max(left - pad, 0), max(top - pad, 0), min(right + pad, ink.width), min(bottom + pad, ink.height)))


def archived_stamp(bucket, stem, run):
    p = OUT / "_stamps" / f"{stem}.png"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        bucket.blob(f"stamps/{run}/{stem}_stamp.png").download_to_filename(p)
    return p


def main():
    from google.cloud import storage
    from stamp_local import lift_to_white

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--styles", nargs="*", default=list(STYLES))
    ap.add_argument("--only", nargs="*", help="photo stems, e.g. san_francisco_2025_08_21")
    args = ap.parse_args()

    bucket = storage.Client(project="eklhad-web").bucket("eklhad-web-private")
    made = 0
    for e in sorted(json.loads(PHOTOS_JSON.read_text()).values(), key=lambda e: e["url"]):
        stem = Path(e["url"]).stem
        run = next((s.get("run") for s in e.get("stamps", []) if s.get("poster") == e.get("poster")), None)
        if not run or (args.only and stem not in args.only):
            continue
        for style in args.styles:
            out = OUT / "stamps" / style / f"{stem}.png"
            if out.exists():
                continue
            out.parent.mkdir(parents=True, exist_ok=True)
            src = archived_stamp(bucket, stem, run)
            if style == "digital":
                led(trim(lift_to_white(Image.open(src)))).save(out)
            else:
                subprocess.run([str(MFLUX), "--model", "flux2-klein-4b", "-q", "8", "--image-paths", str(src),
                                "--width", "768", "--height", "768", "--steps", "4", "--seed", "7",
                                "--prompt", PROMPTS[style], "--output", str(out)], check=True, capture_output=True)
            made += 1
            print(f"{stem} {style}", flush=True)
    print(f"done, {made} stamps")


if __name__ == "__main__":
    main()
