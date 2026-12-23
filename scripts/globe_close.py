"""Cut the sharpest NASA imagery (500 m a pixel) into tiles around the places on the map.

Put the eight 21600x21600 Blue Marble files (July, with bathymetry) in one folder as
A1.jpg to D2.jpg. Credit: NASA Earth Observatory. They come from
  assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x21600x21600.A1.jpg

  uv run --no-project --with pillow --with numpy python scripts/globe_close.py SOURCE web/data/locations.json web/frontend/public/static/globe/earth

Out come close-X-Y.webp on a 64x32 grid, X from 180 W and Y from the north, and the
list of them for CLOSE in web/frontend/src/component/globe/earth.ts. Run it again when
the map gains places somewhere new.
"""
import json
import math
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
SRC, PLACES, OUT = sys.argv[1:4]
COLS, ROWS, PX, DEG = 64, 32, 1350, 5.625
REACH = 1.6  # degrees of sharp ground on every side of a place


def wanted():
    places = json.load(open(PLACES))
    out = set()
    for p in places:
        if p.get("lat") is None or p.get("lng") is None:
            continue
        lat, lng = float(p["lat"]), float(p["lng"])
        wide = REACH / max(0.2, math.cos(math.radians(lat)))
        for dy in (-REACH, 0, REACH):
            for dx in (-wide, 0, wide):
                y = min(ROWS - 1, max(0, int((90 - lat - dy) / DEG)))
                out.add((int(((lng + dx + 180) % 360) / DEG), y))
    return sorted(out)


def cut(job):
    name, tiles = job
    im = Image.open(f"{SRC}/{name}.jpg").convert("RGB")
    size, kept = 0, []
    for x, y in tiles:
        left, top = x % 16 * PX, y % 16 * PX
        t = im.crop((left, top, left + PX, top + PX))
        a = np.asarray(t.resize((90, 90))).astype(int)
        if (a[..., 2] > a[..., 0] + 12).mean() > 0.995:
            continue  # open sea
        path = f"{OUT}/close-{x}-{y}.webp"
        t.save(path, quality=74, method=4)
        size += os.path.getsize(path)
        kept.append((x, y))
    return size, kept


if __name__ == "__main__":
    jobs = {}
    for x, y in wanted():
        jobs.setdefault("ABCD"[x // 16] + str(y // 16 + 1), []).append((x, y))
    with ProcessPoolExecutor(4) as pool:
        done = list(pool.map(cut, sorted(jobs.items(), key=lambda j: -len(j[1]))))
    kept = sorted(t for _, k in done for t in k)
    print(f"{len(kept)} tiles, {sum(s for s, _ in done) / 1e6:.1f} MB")
    print("CLOSE:", " ".join(f"{x}-{y}" for x, y in kept))
