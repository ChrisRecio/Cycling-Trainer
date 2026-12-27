"""Bare-earth elevation sampling along a path, from public lidar-based models on S3."""
import os

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.windows import Window

USGS = ("https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/"
        "{t}/USGS_13_{t}.tif")
HRDEM = ("https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m/"
         "{t}-mosaic-1m-dtm.tif")
MRDEM = "https://canelevation-dem.s3.ca-central-1.amazonaws.com/mrdem-30/mrdem-30-dtm.tif"

os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
if os.environ.get("SSL_CERT_FILE"):
    os.environ.setdefault("CURL_CA_BUNDLE", os.environ["SSL_CERT_FILE"])


def tile_name(source, lon, lat, x, y):
    if source == "usgs":
        return f"n{int(np.ceil(lat)):02d}w{int(np.ceil(-lon)):03d}"
    if source == "mrdem":
        return "canada"
    # HRDEM mosaic tiles are 500 km squares in EPSG:3979, named column_row.
    return f"{int((x + 3000000) // 500000)}_{int((y + 1500000) // 500000)}"


def sample(source, lonlat):
    """Bilinear samples in metres; NaN where the model has no data."""
    lonlat = np.asarray(lonlat, dtype=float)
    out = np.full(len(lonlat), np.nan)
    crs, template = ("EPSG:4269", USGS) if source == "usgs" else ("EPSG:3979", MRDEM if source == "mrdem" else HRDEM)
    x, y = Transformer.from_crs("EPSG:4326", crs, always_xy=True).transform(*lonlat.T)
    tiles = np.array([tile_name(source, lon, lat, a, b)
                      for (lon, lat), a, b in zip(lonlat, x, y)])
    for tile in sorted(set(tiles)):
        idx = np.flatnonzero(tiles == tile)
        with rasterio.open("/vsicurl/" + template.format(t=tile)) as src:
            cols, rows = ~src.transform * (x[idx], y[idx])
            cols, rows = cols - 0.5, rows - 0.5
            # Read block by block so only tiles the road crosses are downloaded.
            size = 512
            keys = np.stack([rows // size, cols // size], 1).astype(int)
            for key in np.unique(keys, axis=0):
                sel = np.flatnonzero((keys == key).all(1))
                r0, c0 = key * size
                block = src.read(1, window=Window(c0, r0, size + 1, size + 1),
                                 boundless=True, fill_value=src.nodata).astype(float)
                block[(block == src.nodata) | (block < -400)] = np.nan
                r, c = rows[sel] - r0, cols[sel] - c0
                ri, ci = np.floor(r).astype(int), np.floor(c).astype(int)
                fr, fc = r - ri, c - ci
                out[idx[sel]] = ((block[ri, ci] * (1 - fc) + block[ri, ci + 1] * fc) * (1 - fr)
                                 + (block[ri + 1, ci] * (1 - fc) + block[ri + 1, ci + 1] * fc) * fr)
    return out
