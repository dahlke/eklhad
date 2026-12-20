#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["Pillow", "pillow-heif", "numpy", "google-cloud-storage"]
# ///
"""
Publishes each style's version of the map's stamp posters and badges to the
public bucket, at paths the map derives from the original URLs:

    stamps/posters/styled/<style>/<poster>.jpg, plus posters/thumbs/styled/...
    stamps/badges/styled/<style>/<badge>.jpg  (Impressionist and Surrealist)

A styled poster keeps the photo as it was taken and swaps the stamp on its
card for the one scripts/style_stamps.py made, so the caption stays the same.
Digital's badges keep the blue tint art.css gives them. Files keep their names
when a stamp is redone, so they are cached for a day rather than a year.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.gcp/eklhad-web-packer.json \
        uv run scripts/style_publish.py [--dry-run] [--styles digital]
"""

import argparse
import io
import json
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from stamp_local import PHOTO_SHARE, SIZE, lift_to_white, paper
from stamp_publish import badge_image
from style_stamps import trim

PHOTOS_JSON = Path(__file__).parent / "../web/data/locationPhotos.json"
OUT = Path.home() / "eklhad-takeout/styled"
STYLES = ("digital", "impressionist", "surrealist")
LEFT_W = round(SIZE[0] * PHOTO_SHARE)


def jpeg(im, quality):
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def poster_of(url):
    p = OUT / "_posters" / Path(url).name
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(urllib.request.urlopen(url, timeout=60).read())
    return Image.open(p).convert("RGB")


def restamp(poster, stamp, style):
    """The poster with a fresh card: clean paper, the new stamp where compose() put the old one, the old caption."""
    panel = paper((SIZE[0] - LEFT_W, SIZE[1]))
    caption_top = round(SIZE[1] * 0.75)  # compose() ends the stamp band at 0.74 and starts the text at 0.79
    panel.paste(poster.crop((LEFT_W, caption_top, SIZE[0], SIZE[1])), (0, caption_top))
    art = stamp if style == "digital" else trim(lift_to_white(stamp))
    box = ImageOps.contain(art, (round(panel.width * 0.62), round(SIZE[1] * 0.30)))
    band_top, band_bottom = round(SIZE[1] * 0.38), round(SIZE[1] * 0.74)
    x, y = (panel.width - box.width) // 2, band_top + (band_bottom - band_top - box.height) // 2
    if style == "digital":
        panel.paste(box, (x, y))  # an LED sign sits on the paper as it is
    else:
        region = panel.crop((x, y, x + box.width, y + box.height))
        panel.paste(Image.fromarray((np.asarray(region, float) * np.asarray(box, float) / 255).astype(np.uint8)), (x, y))
    out = poster.copy()
    out.paste(panel, (LEFT_W, 0))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="build the files but upload nothing")
    ap.add_argument("--styles", nargs="*", default=list(STYLES))
    ap.add_argument("--only", nargs="*", help="photo stems, e.g. san_francisco_2025_08_21")
    args = ap.parse_args()

    bucket = None
    if not args.dry_run:
        from google.cloud import storage
        bucket = storage.Client(project="eklhad-web").bucket("eklhad-web-public")

    sent, missing = 0, []
    for place, e in sorted(json.loads(PHOTOS_JSON.read_text()).items()):
        stem = Path(e["url"]).stem
        if not e.get("poster") or (args.only and stem not in args.only):
            continue
        for style in args.styles:
            src = OUT / "stamps" / style / f"{stem}.png"
            if not src.exists():
                missing.append(f"{place} ({style})")
                continue
            stamp = Image.open(src).convert("RGB")
            poster = restamp(poster_of(e["poster"]), stamp, style)
            name = Path(e["poster"]).stem
            files = {f"stamps/posters/styled/{style}/{name}.jpg": jpeg(poster, 85),
                     f"stamps/posters/thumbs/styled/{style}/{name}.jpg": jpeg(poster.resize((480, 360), Image.LANCZOS), 82)}
            if style != "digital" and e.get("badge"):
                files[f"stamps/badges/styled/{style}/{Path(e['badge']).stem}.jpg"] = jpeg(badge_image(stamp), 88)
            if args.dry_run and args.only:
                poster.save(OUT / f"_check_{stem}_{style}.jpg", quality=85)
            for path, data in files.items():
                if bucket:
                    blob = bucket.blob(path)
                    blob.cache_control = "public,max-age=86400"
                    blob.upload_from_string(data, content_type="image/jpeg")
                sent += 1
        print(".", end="", flush=True)
    print(f"\n{sent} files {'built' if args.dry_run else 'uploaded'}; no stamp for: {', '.join(missing) or 'none'}")


if __name__ == "__main__":
    main()
