#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["Pillow", "google-auth", "requests"]
# ///
"""
Repaints the map's photos in the home page's art styles with Gemini 3.1 Flash
Image on Vertex AI (project eklhad-web), one 1K image per photo per style.

Resumable: a photo that already has an output is skipped. A 429 makes no image
and is retried after a pause; any other error stops the run. --max caps the
billed calls for this run (about $0.067 each).

A photo the model refused is skipped unless named with --only.

Usage:
    GOOGLE_APPLICATION_CREDENTIALS=~/.gcp/eklhad-web-packer.json \
        uv run scripts/style_photos.py --only chicago_2023_10_12 --styles surrealist --max 2
    uv run scripts/style_photos.py --max 700
"""

import argparse
import base64
import io
import json
import time
import urllib.request
from pathlib import Path

import google.auth
import requests
from google.auth.transport.requests import AuthorizedSession
from PIL import Image, ImageOps

PHOTOS_JSON = Path(__file__).parent / "../web/data/locationPhotos.json"
OUT = Path.home() / "eklhad-takeout/styled"
URL = ("https://aiplatform.googleapis.com/v1/projects/eklhad-web/locations/global/"
       "publishers/google/models/gemini-3.1-flash-image:generateContent")

NOTES = {  # extra words for photos the model otherwise refuses
    "bay_hill_2018_08_28": " Paint the dog's headband as plain red dotted bows, not any character's ears.",
}

KEEP = (" Keep the same composition, framing and main subject so the place stays recognizable."
        " Fill the whole frame edge to edge: no border, no picture frame, no text, no signature, no letters."
        " Do not add any people, figures, faces or children: keep exactly the people in the photo, the same number,"
        " the same ages, in the same places, and leave empty places empty.")
PEOPLE = (" Any people stay exactly who they are: true proportions, faces, hands, bodies and clothes,"
          " nothing melted, stretched, merged or replaced. Wheelchairs and other mobility aids stay whole.")
STYLES = {
    "impressionist": ("Repaint this photograph as an original oil painting in the manner of 1870s French Impressionism:"
                      " short broken brushstrokes, visible thick paint, colored shadows in blue and violet,"
                      " shimmering natural light, soft edges. Paint the people with the same brushwork as the rest."
                      + PEOPLE + KEEP),
    "surrealist": ("Repaint this photograph as an original oil painting in the manner of 1930s Surrealism:"
                   " smooth precise brushwork, dreamlike muted sand, ochre and teal palette, long hard shadows,"
                   " deep empty horizon. The setting itself must be transformed, not just recolored: buildings,"
                   " landscape and objects melt, droop or float in impossible ways." + PEOPLE
                   + " Only the world around them becomes surreal." + KEEP),
}
RATIOS = {"1:1": 1, "3:2": 1.5, "2:3": 2 / 3, "3:4": .75, "4:3": 4 / 3, "4:5": .8, "5:4": 1.25,
          "9:16": 9 / 16, "16:9": 16 / 9, "21:9": 21 / 9}


def source(slug, url):
    p = OUT / "_source" / f"{slug}.jpg"
    if not p.exists():
        p.parent.mkdir(parents=True, exist_ok=True)
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(urllib.request.urlopen(url, timeout=120).read()))).convert("RGB")
        im.thumbnail((1280, 1280))
        im.save(p, quality=92)
    return p


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", nargs="*", help="photo slugs, e.g. chicago_2023_10_12")
    ap.add_argument("--styles", nargs="*", default=list(STYLES))
    ap.add_argument("--max", type=int, required=True, help="most billed calls this run")
    ap.add_argument("--gap", type=float, default=6, help="seconds between calls")
    args = ap.parse_args()

    photos = {Path(e["url"]).stem: e["url"] for e in json.loads(PHOTOS_JSON.read_text()).values()}
    slugs = [s for s in sorted(photos) if (not args.only or s in args.only)]
    http = AuthorizedSession(google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])[0])
    log = OUT / "calls.jsonl"
    # A refusal (200 with no image) is still billed, so don't ask again.
    refused = {(e["slug"], e["style"]) for e in map(json.loads, log.open()) if e.get("note") and e["status"] == 200} if log.exists() else set()
    billed = 0
    for style in args.styles:
        (OUT / style).mkdir(parents=True, exist_ok=True)
    for slug in slugs:
        for style in args.styles:
            out = OUT / style / f"{slug}.png"
            if out.exists() or ((slug, style) in refused and not args.only):
                continue
            if billed >= args.max:
                print(f"stopped at the cap of {args.max} calls")
                return
            src = source(slug, photos[slug])
            w, h = Image.open(src).size
            ratio = min(RATIOS, key=lambda r: abs(RATIOS[r] - w / h))
            body = {"contents": [{"role": "user", "parts": [
                        {"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(src.read_bytes()).decode()}},
                        {"text": STYLES[style] + NOTES.get(slug, "")}]}],
                    "generationConfig": {"responseModalities": ["TEXT", "IMAGE"],
                                         "imageConfig": {"aspectRatio": ratio, "imageSize": "1K"}}}
            r = None
            for wait in (30, 60, 120, 240, 480):
                try:
                    r = http.post(URL, json=body, timeout=300)
                except requests.ConnectionError:
                    print(f"connection dropped, waiting {wait}s", flush=True)
                    time.sleep(wait)
                    continue
                if r.status_code != 429:
                    break
                print(f"429, waiting {wait}s", flush=True)
                time.sleep(wait)
            if r is None:
                raise SystemExit("stopped: the connection kept dropping")
            entry = {"slug": slug, "style": style, "status": r.status_code, "t": int(time.time())}
            if r.ok:
                billed += 1
                d = r.json()
                entry["usage"] = d.get("usageMetadata")
                parts = d.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                img = [p for p in parts if "inlineData" in p and not p.get("thought")]
                if img:
                    Image.open(io.BytesIO(base64.b64decode(img[-1]["inlineData"]["data"]))).convert("RGB").save(out)
                else:
                    entry["note"] = str(d.get("candidates"))[:300]
            else:
                entry["note"] = r.text[:400]
            with log.open("a") as f:
                f.write(json.dumps(entry) + "\n")
            print(slug, style, r.status_code, entry.get("note", ""), flush=True)
            if not r.ok:
                raise SystemExit("stopped on an error")
            time.sleep(args.gap)
    print(f"done, {billed} billed calls this run")


if __name__ == "__main__":
    main()
