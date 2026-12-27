"""
Real landmarks for the 3D world, from Overture Maps: city skylines, ski runs and lifts, a ski village and the
cog railway. Writes src/renderer/public/world/landmarks.json, shared by every course that comes near one.

Each shape is a list of whole numbers: the first longitude and latitude in 1/100000 degree, then steps from there.
The buildings that people would know by sight are drawn by hand in src/renderer/world/landmarks.ts instead.
"""
import json
import pathlib
from concurrent.futures import ThreadPoolExecutor

import pyarrow.fs as fs
import shapely

import fetch_roads as overture

OUT = pathlib.Path(__file__).parents[2] / "src/renderer/public/world/landmarks.json"
BASE = f"overturemaps-us-west-2/release/{overture.RELEASE}"
METRES = 111200  # in one degree of latitude

# Name: bounds, and the lowest building worth drawing, in metres. Low ones stay hidden behind these.
CITIES = {
    "vancouver": ((-123.150, 49.268, -123.095, 49.2952), 60),
    "seattle": ((-122.360, 47.595, -122.320, 47.630), 70),
    "bellevue": ((-122.206, 47.605, -122.184, 47.623), 55),
    "coeur-dalene": ((-116.800, 47.668, -116.770, 47.682), 45),
}
MOUNTAINS = {
    "whiteface": (-73.915, 44.338, -73.840, 44.380),
    "tremblant": (-74.605, 46.190, -74.505, 46.250),
    "cypress": (-123.235, 49.370, -123.165, 49.425),
    "camp-fortune": (-75.870, 45.500, -75.830, 45.520),
    "wildcat": (-71.250, 44.245, -71.185, 44.280),
}
VILLAGES = {"tremblant-village": (-74.5925, 46.2050, -74.5780, 46.2180)}
# Buildings whose outlines landmarks.ts builds on, by their names on the map, and a box around each.
NAMED = {
    "Whiteface Castle": (-73.908, 44.366, -73.905, 44.369),
    "Whiteface Mountain Observatory": (-73.904, 44.365, -73.902, 44.367),
    "Sherman Adams Summit Building": (-71.305, 44.269, -71.301, 44.272),
    "Tip Top House": (-71.305, 44.269, -71.301, 44.272),
    "Summit Stage Office": (-71.305, 44.269, -71.301, 44.272),
    "Summit Building": (-121.916, 37.880, -121.912, 37.883),
    "Intervales Base Lodge": (-73.965, 44.256, -73.962, 44.258),
    "Mokuaikaua Church": (-155.995, 19.638, -155.992, 19.641),
    "Buffalo Bill Memorial Museum": (-105.240, 39.732, -105.237, 39.735),
}
RAILWAYS = {"cog-railway": (-71.355, 44.265, -71.300, 44.280)}


def rows(kind, areas, columns):
    """Everything of one Overture kind that touches the areas, as (area, row, shape)."""
    overture.AREAS.clear()
    overture.AREAS.update(areas)
    overture.COLUMNS = ["geometry", "bbox", "class", "subtype", *columns]
    files = [f.path for f in overture.s3.get_file_info(fs.FileSelector(f"{BASE}/{kind}"))]
    with ThreadPoolExecutor(24) as pool:
        hits = [h for found in pool.map(lambda p: list(overture.matching_groups(p)), files) for h in found]
    with ThreadPoolExecutor(6) as pool:
        for area, table in pool.map(overture.read_group, hits):
            for row in table.to_pylist():
                yield area, row, shapely.from_wkb(row["geometry"])


def pack(points):
    whole = [(round(x * 1e5), round(y * 1e5)) for x, y in points]
    out = [*whole[0]]
    for a, b in zip(whole, whole[1:]):
        if a != b:
            out += [b[0] - a[0], b[1] - a[1]]
    return out


def outline(shape, slack):
    """The outer ring, going round once, with corners closer than `slack` metres to a straight wall left out."""
    if shape.geom_type == "MultiPolygon":
        shape = max(shape.geoms, key=lambda g: g.area)
    return pack(shapely.geometry.polygon.orient(shape).simplify(slack / METRES).exterior.coords[:-1])


def lines(shape):
    return list(shape.geoms) if shape.geom_type.startswith("Multi") else [shape]


def main():
    towers, village = [], []
    for area, row, shape in rows("theme=buildings/type=building", {**{k: v[0] for k, v in CITIES.items()}, **VILLAGES}, ["height"]):
        size = shape.area * METRES ** 2 * 0.68
        if area in CITIES and (row["height"] or 0) >= CITIES[area][1] and size > 150:
            towers.append([round(row["height"]), *outline(shape, 3)])
        elif area in VILLAGES and size > 140:
            village.append([round(row["height"] or 11), *outline(shape, 1.5)])

    sites = {row["names"]["primary"]: outline(shape, 0.4) for area, row, shape in rows("theme=buildings/type=building", NAMED, ["names"])
             if row["names"] and row["names"]["primary"] == area}

    runs, slopes = [], []
    for _, row, shape in rows("theme=base/type=land_use", MOUNTAINS, []):
        if row["subtype"] != "winter_sports" or row["class"] not in ("downhill", "snow_park"):
            continue
        if shape.geom_type.endswith("Polygon"):
            slopes += [outline(g, 6) for g in lines(shape)]
        else:
            runs += [pack(g.simplify(6 / METRES).coords) for g in lines(shape)]

    lifts = []
    for _, row, shape in rows("theme=base/type=infrastructure", MOUNTAINS, []):
        if row["class"] in ("chair_lift", "gondola") and shape.geom_type == "LineString" and shape.length * METRES > 250:
            lifts.append([int(row["class"] == "gondola"), *pack(shape.simplify(4 / METRES).coords)])

    rails = [pack(g.simplify(1 / METRES).coords) for _, row, shape in rows("theme=transportation/type=segment", RAILWAYS, [])
             if row["subtype"] == "rail" for g in lines(shape)]

    data = {"towers": towers, "village": village, "runs": runs, "slopes": slopes, "lifts": lifts, "rails": rails}
    data = {k: sorted(v) for k, v in data.items()} | {"sites": dict(sorted(sites.items()))}
    OUT.write_text(json.dumps(data, separators=(",", ":")) + "\n")
    print({k: len(v) for k, v in data.items()}, OUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
