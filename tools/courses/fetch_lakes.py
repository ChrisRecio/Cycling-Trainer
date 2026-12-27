"""Adds the real lakes and ponds near each course to courses/*.json, from Overture Maps.

Usage: python fetch_lakes.py [route ids]
"""
import json
import math
import pathlib
from concurrent.futures import ThreadPoolExecutor

import pyarrow.fs as fs
import shapely
from shapely.geometry import LineString, Polygon, box

import fetch_roads as fr
from routes import chosen

ROOT = f"overturemaps-us-west-2/release/{fr.RELEASE}/theme=base/type=water"
COURSES = pathlib.Path(__file__).resolve().parents[2] / "courses"
KM = 1 / 111.2
REACH = 2.2 * KM
SMALL_REACH = 0.5 * KM
VIEW = 10 * KM  # a great lake is cut off here, beyond what the ride draws
KINDS = {"ocean", "lake", "pond", "reservoir", "water", "lagoon", "basin"}


def simplify(poly, near):
    """Shorelines to 4 metres by the road and 25 metres far from it."""
    fine = poly.simplify(4 / 111200)
    rings = []
    for ring in [fine.exterior, *fine.interiors]:
        points, run = [], []
        for p in ring.coords:
            if shapely.contains_xy(near, *p):
                points += thin(run) + [p]
                run = []
            else:
                run.append(p)
        rings.append(points + thin(run))
    coarse = Polygon(rings[0], [r for r in rings[1:] if len(r) > 3])
    return coarse if coarse.is_valid else fine


def thin(run):
    return list(LineString(run).simplify(25 / 111200).coords) if len(run) > 2 else run


if __name__ == "__main__":
    fr.COLUMNS = ["geometry", "bbox", "names", "class", "subtype"]
    files = [f.path for f in fr.s3.get_file_info(fs.FileSelector(ROOT))]
    with ThreadPoolExecutor(16) as pool:
        hits = [h for found in pool.map(lambda p: list(fr.matching_groups(p)), files) for h in found]
    print(len(files), "files", len(hits), "parts")
    with ThreadPoolExecutor(6) as pool:
        parts = list(pool.map(fr.read_group, hits))
    for spec in chosen(roads=True):
        area, path = spec["area"], COURSES / f"{spec['id']}.json"
        course = json.loads(path.read_text())
        line = LineString([p[:2] for p in course["points"]])
        x0, y0, x1, y1 = line.bounds
        view = box(x0 - VIEW / math.cos(math.radians(y0)), y0 - VIEW, x1 + VIEW / math.cos(math.radians(y0)), y1 + VIEW)
        near = line.buffer(REACH)
        found = []
        for where, table in parts:
            if where != area:
                continue
            for row in table.to_pylist():
                shape = shapely.from_wkb(row["geometry"])
                if shape.geom_type not in ("Polygon", "MultiPolygon") or row["subtype"] not in KINDS:
                    continue
                shape = shape.intersection(view)
                for poly in getattr(shape, "geoms", [shape]):
                    if poly.geom_type != "Polygon":
                        continue
                    hectares = poly.area * 111200 ** 2 * 0.7 / 1e4
                    if hectares < 0.6 or poly.distance(line) > REACH:
                        continue
                    if "network" in course and hectares < 4 and poly.distance(line) > SMALL_REACH:
                        continue  # a whole area has hundreds of ponds that nobody sees behind the trees
                    simple = simplify(poly, near)
                    name = (row["names"] or {}).get("primary")
                    rings = [[[round(x, 5), round(y, 5)] for x, y in ring.coords[:-1]]
                             for ring in [simple.exterior, *[r for r in simple.interiors if r.length > 0.002]]]
                    found.append({**({"name": name} if name else {}), "rings": rings, "_area": hectares, "_far": poly.distance(line) / KM})
        found.sort(key=lambda w: -w["_area"])
        for w in found[:14]:
            print(spec["id"], w.get("name"), f"{w['_area']:.0f} ha, {w['_far'] * 1000:.0f} m from the road")
        print(spec["id"], len(found), "lakes", sum(len(r) for w in found for r in w["rings"]), "points")
        course["lakes"] = [{k: v for k, v in w.items() if k[0] != "_"} for w in found]
        path.write_text(json.dumps(course, separators=(",", ":"), ensure_ascii=False))
