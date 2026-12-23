"""Cut public Earth imagery into the files the realistic globe at /fly loads.

Put these in one folder, then run the script with that folder and an output folder:

  color.jpg   NASA Blue Marble Next Generation, July, with bathymetry, 21600x10800
              assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x21600x10800.jpg
  night.jpg   NASA Black Marble 2012, gray, 3 km
              assets.science.nasa.gov/content/dam/science/esd/eo/images/imagerecords/144000/144896/BlackMarble_2012_3km_gray.jpg
  tiles/4-X-Y.png  Mapzen Terrain Tiles in terrarium format, zoom 4 (credit: Mapzen, SRTM, GMTED2010, ETOPO1)
              s3.amazonaws.com/elevation-tiles-prod/terrarium/4/X/Y.png

  uv run --no-project --with pillow --with scipy python scripts/globe_earth.py SOURCE web/frontend/public/static/globe/earth

Out come base.webp (whole planet), tile-X-Y.webp (16x8 close-up tiles, land only),
height.webp (square root of height over 8848 m), water.webp, night.webp and clouds.webp.
"""
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = sys.argv[1], sys.argv[2]
W, H = 4096, 2048
COLS, ROWS = 16, 8


def save(name, a, q=88):
    Image.fromarray(np.clip(a, 0, 255).astype("uint8")).save(f"{OUT}/{name}.webp", quality=q, method=4)


def elevation():
    m = np.zeros((4096, 4096), "float32")
    for x in range(16):
        for y in range(16):
            t = np.asarray(Image.open(f"{SRC}/tiles/4-{x}-{y}.png").convert("RGB"), "float32")
            m[y * 256:(y + 1) * 256, x * 256:(x + 1) * 256] = t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768
    lat = np.radians(90 - (np.arange(H) + 0.5) / H * 180)
    clip = np.clip(lat, np.radians(-85), np.radians(85))
    row = (1 - np.arcsinh(np.tan(clip)) / np.pi) / 2 * 4096 - 0.5
    out = map_coordinates(m, np.meshgrid(row, np.arange(W), indexing="ij"), order=1, mode="nearest")
    out[lat > np.radians(85)] = -100
    return out


def clouds():
    """Drifting banks of cloud: swirled noise, thick where the real sky tends to be."""
    w, h, rng = 2048, 1024, np.random.default_rng(11)
    lat = np.pi / 2 - (np.arange(h) + 0.5) / h * np.pi
    lng = (np.arange(w) + 0.5) / w * 2 * np.pi
    la, lo = np.meshgrid(lat, lng, indexing="ij")
    p = np.stack([np.cos(la) * np.cos(lo), np.sin(la), np.cos(la) * np.sin(lo)])
    grid = rng.random((48, 48, 48)).astype("float32")

    def fbm(q, octaves, f):
        s, a = 0, 0.5
        for k in range(octaves):
            s = s + a * map_coordinates(grid, (q + 1.3 * k + 2) * f * 2**k, order=1, mode="grid-wrap")
            a *= 0.52
        return s
    warp = np.stack([fbm(p + o, 4, 2.6) for o in (0, 5, 9)]) - 0.48
    q = p + warp * np.array([1.0, 0.35, 1.0])[:, None, None] * 0.75
    n = fbm(q, 7, 3.4)
    d = np.degrees(la)
    # Equator and storm tracks are cloudy, the desert belts are clear
    belt = 0.10 * np.exp(-((d - 5) / 8) ** 2) + 0.11 * np.exp(-((abs(d) - 55) / 14) ** 2) - 0.10 * np.exp(-((abs(d) - 24) / 9) ** 2)
    v = np.clip((n + belt - 0.50) / 0.26, 0, 1)
    save("clouds", gaussian_filter(v, 0.6) * 255, 90)
    return (v > 0.3).mean()


def tile(xy):
    x, y = xy
    im = np.load(f"{SRC}/color.npy", mmap_mode="r")
    a = np.asarray(im[y * 1350:(y + 1) * 1350, x * 1350:(x + 1) * 1350])
    Image.fromarray(a).save(f"{OUT}/tile-{x}-{y}.webp", quality=80, method=4)
    return os.path.getsize(f"{OUT}/tile-{x}-{y}.webp")


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    color = Image.open(f"{SRC}/color.jpg").convert("RGB")
    np.save(f"{SRC}/color.npy", np.asarray(color))
    ele = elevation()
    land = ele > 0
    jobs = [(x, y) for x in range(COLS) for y in range(ROWS) if land[y * 256:(y + 1) * 256, x * 256:(x + 1) * 256].mean() > 0.002]
    with ProcessPoolExecutor(6) as pool:
        sizes = pool.map(tile, jobs, chunksize=4)
        cover = pool.submit(clouds)
        color.resize((5400, 2700), Image.LANCZOS).save(f"{OUT}/base.webp", quality=84, method=4)
        save("height", np.sqrt(np.clip(ele, 0, 8848) / 8848) * 255, 92)
        save("water", gaussian_filter((~land).astype("float32"), 0.7) * 255, 88)
        Image.open(f"{SRC}/night.jpg").convert("L").resize((W, H), Image.LANCZOS).save(f"{OUT}/night.webp", quality=86, method=4)
        print(f"{len(jobs)} tiles, {sum(sizes) / 1e6:.1f} MB, cloud cover {cover.result():.0%}")
    # Paste into TILES in web/frontend/src/component/globe/earth.ts
    print("TILES:", [f"{sum(1 << y for a, y in jobs if a == x):02x}" for x in range(COLS)])
