"""The real hills around each course, as a height grid the ride draws: src/renderer/public/world/land-<course>.pack.

Heights sit on the course's own metre grid (see src/shared/course.ts), south row first.
"""
import json
import math
import pathlib
import sys

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from scipy import ndimage

import elevation

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "graphics"))
from pack import write_pack  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]
STEP = 40.0
MARGIN = 7000.0
PER_LAT = math.pi / 180 * 6371008.8


def tiles(source, lon, lat):
    if source == "usgs":
        for a in range(math.floor(lon[0]), math.floor(lon[1]) + 1):
            for b in range(math.floor(lat[0]), math.floor(lat[1]) + 1):
                yield elevation.USGS.format(t=elevation.tile_name(source, a + 0.5, b + 0.5, 0, 0))
    else:
        to = elevation.Transformer.from_crs("EPSG:4326", "EPSG:3979", always_xy=True)
        names = {elevation.tile_name(source, 0, 0, *to.transform(a, b)) for a in lon for b in lat}
        for t in names:
            yield elevation.HRDEM.format(t=t)


for name, source in (("lake-placid", "usgs"), ("mont-tremblant", "hrdem")):
    if sys.argv[1:] and name not in sys.argv[1:]:
        continue
    pts = np.array(json.loads((ROOT / f"courses/ironman-{name}.json").read_text())["points"])
    lon0, lat0 = pts[0, :2]
    per_lon = PER_LAT * math.cos(math.radians(lat0))
    x, y = (pts[:, 0] - lon0) * per_lon, (pts[:, 1] - lat0) * PER_LAT
    x0, y0 = (np.floor((v.min() - MARGIN) / STEP) * STEP for v in (x, y))
    w, h = (int((v.max() + MARGIN - v0) / STEP) + 1 for v, v0 in ((x, x0), (y, y0)))
    # Pixel centres land on the grid.
    west, north = lon0 + (x0 - STEP / 2) / per_lon, lat0 + (y0 + (h - 0.5) * STEP) / PER_LAT
    grid = from_origin(west, north, STEP / per_lon, STEP / PER_LAT)
    z = np.full((h, w), np.nan)
    for url in tiles(source, (west, west + w * STEP / per_lon), (north - h * STEP / PER_LAT, north)):
        # Read the ready-made reduced copy closest to 20 m instead of every centimetre of a huge file.
        with rasterio.open("/vsicurl/" + url) as src:
            fine = src.res[0] * (PER_LAT if source == "usgs" else 1)
            level = max((i for i, k in enumerate(src.overviews(1)) if fine * k <= 22), default=None)
        with rasterio.open("/vsicurl/" + url, **({} if level is None else {"overview_level": level})) as src, WarpedVRT(
                src, crs="EPSG:4326", transform=grid, width=w, height=h, resampling=Resampling.average, nodata=-32767) as vrt:
            part = vrt.read(1).astype(float)
        z = np.where(np.isnan(z) & (part > -400), part, z)
    missing = np.isnan(z)
    near = ndimage.distance_transform_edt(missing, return_distances=False, return_indices=True)
    z = z[near[0], near[1]][::-1]
    i, j = np.round((x - x0) / STEP).astype(int), np.round((y - y0) / STEP).astype(int)
    print(name, w, "x", h, f"heights {z.min():.0f}-{z.max():.0f} m, missing {missing.mean():.2%},",
          f"off the road by {np.abs(z[j, i] - pts[:, 2]).mean():.1f} m on average")
    write_pack(ROOT / f"src/renderer/public/world/land-ironman-{name}.pack",
               {"x": float(x0), "y": float(y0), "step": STEP, "width": w, "height": h},
               {"decimetres": np.round(z * 10).astype("<i2")})
