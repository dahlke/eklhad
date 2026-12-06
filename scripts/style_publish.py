#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["Pillow", "google-cloud-storage"]
# ///
"""
Publishes the copies from style_photos.py and style_led.py to the public bucket, at paths the
map derives from each place's poster (or photo) URL:

    stamps/posters/styled/<style>/<poster>.jpg, plus posters/thumbs/styled/...
    photos/styled/<style>/<photo>.jpg, plus photos/thumbs/styled/...  (places with no poster)

A styled poster is the place's own poster with the repaint in place of the
photo, so the stamp and its caption stay the same. Files keep their names when
a repaint is redone, so they are cached for a day rather than a year.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.gcp/eklhad-web-packer.json \
        uv run scripts/style_publish.py [--dry-run] [--styles digital]
"""

import argparse
import io
import json
import urllib.request
from pathlib import Path

from PIL import Image, ImageOps

PHOTOS_JSON = Path(__file__).parent / "../web/data/locationPhotos.json"
OUT = Path.home() / "eklhad-takeout/styled"
BASE = "https://storage.googleapis.com/eklhad-web-public/"
STYLES = ("digital", "impressionist", "surrealist")
PHOTO_W = round(1600 * 0.58)  # stamp_local.py's poster: the photo fills the left 58% of 1600x1200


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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true", help="build the files but upload nothing")
    ap.add_argument("--styles", nargs="*", default=list(STYLES))
    args = ap.parse_args()

    bucket = None
    if not args.dry_run:
        from google.cloud import storage
        bucket = storage.Client(project="eklhad-web").bucket("eklhad-web-public")

    sent, missing = 0, []
    for place, e in sorted(json.loads(PHOTOS_JSON.read_text()).items()):
        stem = Path(e["url"]).stem
        for style in args.styles:
            src = OUT / style / f"{stem}.png"
            if not src.exists():
                missing.append(f"{place} ({style})")
                continue
            paint = Image.open(src).convert("RGB")
            if e.get("poster"):
                poster = poster_of(e["poster"])
                poster.paste(ImageOps.fit(paint, (PHOTO_W, poster.height), Image.LANCZOS), (0, 0))
                name = Path(e["poster"]).stem
                files = {f"stamps/posters/styled/{style}/{name}.jpg": jpeg(poster, 85),
                         f"stamps/posters/thumbs/styled/{style}/{name}.jpg": jpeg(poster.resize((480, 360), Image.LANCZOS), 82)}
            else:
                thumb = paint.resize((400, round(paint.height * 400 / paint.width)), Image.LANCZOS)
                files = {f"photos/styled/{style}/{stem}.jpg": jpeg(paint, 88),
                         f"photos/thumbs/styled/{style}/{stem}.jpg": jpeg(thumb, 85)}
            for path, data in files.items():
                if bucket:
                    blob = bucket.blob(path)
                    blob.cache_control = "public,max-age=86400"
                    blob.upload_from_string(data, content_type="image/jpeg")
                sent += 1
        print(".", end="", flush=True)
    print(f"\n{sent} files {'built' if args.dry_run else 'uploaded'}; no repaint for: {', '.join(missing) or 'none'}")


if __name__ == "__main__":
    main()
