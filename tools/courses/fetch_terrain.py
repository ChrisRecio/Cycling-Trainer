"""The real hills, woods and bare ground around each course, as grids the ride draws: src/renderer/public/world/land-<course>.pack.

Heights sit on the course's own metre grid (see src/shared/course.ts), south row first.
Usage: python fetch_terrain.py [route ids]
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
from routes import chosen

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "graphics"))
from pack import write_pack  # noqa: E402

ROOT = pathlib.Path(__file__).resolve().parents[2]
STEP = 40.0
MARGIN = 7000.0
SEEN = 9600.0  # metres; the ride draws nothing farther from the road
WORLDCOVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{t}_Map.tif"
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


def read(url, grid, w, h, level=None, **options):
    with rasterio.open("/vsicurl/" + url, **({} if level is None else {"overview_level": level})) as src, WarpedVRT(
            src, crs="EPSG:4326", transform=grid, width=w, height=h, **options) as vrt:
        return vrt.read(1)


def cover(lon, lat, grid, w, h, road):
    """
    Shares of each cell under trees and without plants, from 10 m satellite classes.
    The asphalt and its blurred edges take the class of the land beside them. `road` is in cells from the south-west.
    """
    fine = grid * grid.scale(0.25)
    classes = np.zeros((h * 4, w * 4), np.uint8)
    for a in range(math.floor(lon[0] / 3) * 3, math.ceil(lon[1]), 3):
        for b in range(math.floor(lat[0] / 3) * 3, math.ceil(lat[1]), 3):
            tile = f"{'N' if b >= 0 else 'S'}{abs(b):02d}{'E' if a >= 0 else 'W'}{abs(a):03d}"
            part = read(WORLDCOVER.format(t=tile), fine, w * 4, h * 4, resampling=Resampling.nearest, nodata=0)
            classes = np.where(classes == 0, part, classes)
    on_road = np.zeros(classes.shape, bool)
    on_road[h * 4 - 1 - np.floor((road[1] + 0.5) * 4).astype(int), np.floor((road[0] + 0.5) * 4).astype(int)] = True
    beside = ndimage.distance_transform_edt(ndimage.distance_transform_edt(~on_road) <= 2.5, return_distances=False, return_indices=True)
    classes = classes[beside[0], beside[1]]
    share = lambda hit: hit.reshape(h, 4, w, 4).mean((1, 3))[::-1]
    return share(classes == 10), share(np.isin(classes, (60, 70, 100)))


for spec in chosen(roads=True):
    name, source = spec["id"], spec["elevation"]
    pts = np.array(json.loads((ROOT / f"courses/{name}.json").read_text())["points"])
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
        part = read(url, grid, w, h, level, resampling=Resampling.average, nodata=-32767).astype(float)
        z = np.where(np.isnan(z) & (part > -400), part, z)
    if source == "hrdem" and np.isnan(z).any():  # places without lidar
        part = read(elevation.MRDEM, grid, w, h, resampling=Resampling.bilinear, nodata=-32767).astype(float)
        z = np.where(np.isnan(z) & (part > -400), part, z)
    missing = np.isnan(z)
    near = ndimage.distance_transform_edt(missing, return_distances=False, return_indices=True)
    z = z[near[0], near[1]][::-1]
    i, j = np.round((x - x0) / STEP).astype(int), np.round((y - y0) / STEP).astype(int)
    print(name, w, "x", h, f"heights {z.min():.0f}-{z.max():.0f} m, missing {missing.mean():.2%},",
          f"off the road by {np.abs(z[j, i] - pts[:, 2]).mean():.1f} m on average")
    on_road = np.zeros((h, w), bool)
    on_road[j, i] = True
    unseen = ndimage.distance_transform_edt(~on_road) * STEP > SEEN
    trees, bare = cover((west, west + w * STEP / per_lon), (north - h * STEP / PER_LAT, north), grid, w, h,
                        ((x - x0) / STEP, (y - y0) / STEP))
    print(f"  {trees[~unseen].mean():.0%} woods, {bare[~unseen].mean():.0%} bare")
    z[unseen] = 0
    # Sixteen steps are plenty, and pack smaller.
    trees, bare = (np.where(unseen, 0, np.round(v * 15)).astype("u1") * 17 for v in (trees, bare))
    write_pack(ROOT / f"src/renderer/public/world/land-{name}.pack",
               {"x": float(x0), "y": float(y0), "step": STEP, "width": w, "height": h},
               {"decimetres": np.round(z * 10).astype("<i2"), "trees": trees, "bare": bare})
