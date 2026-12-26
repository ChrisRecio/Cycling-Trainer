"""Adds the real lakes and ponds near each course to courses/*.json, from Overture Maps."""
import json
import pathlib
from concurrent.futures import ThreadPoolExecutor

import pyarrow.fs as fs
import shapely
from shapely.geometry import LineString, Point

import fetch_roads as fr

ROOT = f"overturemaps-us-west-2/release/{fr.RELEASE}/theme=base/type=water"
COURSES = pathlib.Path(__file__).resolve().parents[2] / "courses"
KM = 1 / 111.2
REACH = 2.2 * KM
KINDS = {"lake", "pond", "reservoir", "water", "lagoon", "basin"}

if __name__ == "__main__":
    fr.COLUMNS = ["geometry", "bbox", "names", "class", "subtype"]
    files = [f.path for f in fr.s3.get_file_info(fs.FileSelector(ROOT))]
    with ThreadPoolExecutor(16) as pool:
        hits = [h for found in pool.map(lambda p: list(fr.matching_groups(p)), files) for h in found]
    print(len(files), "files", len(hits), "parts")
    with ThreadPoolExecutor(6) as pool:
        parts = list(pool.map(fr.read_group, hits))
    for area in fr.AREAS:
        path = COURSES / f"ironman-{area}.json"
        course = json.loads(path.read_text())
        line = LineString([p[:2] for p in course["points"]])
        found = []
        for where, table in parts:
            if where != area:
                continue
            for row in table.to_pylist():
                shape = shapely.from_wkb(row["geometry"])
                if shape.geom_type not in ("Polygon", "MultiPolygon") or row["subtype"] not in KINDS:
                    continue
                for poly in getattr(shape, "geoms", [shape]):
                    hectares = poly.area * 111200 ** 2 * 0.7 / 1e4
                    if hectares < 0.6 or poly.distance(line) > REACH:
                        continue
                    simple = poly.simplify(4 / 111200)
                    name = (row["names"] or {}).get("primary")
                    rings = [[[round(x, 5), round(y, 5)] for x, y in ring.coords[:-1]]
                             for ring in [simple.exterior, *[r for r in simple.interiors if r.length > 0.002]]]
                    found.append({**({"name": name} if name else {}), "rings": rings, "_area": hectares, "_far": poly.distance(line) / KM})
        found.sort(key=lambda w: -w["_area"])
        for w in found[:14]:
            print(area, w.get("name"), f"{w['_area']:.0f} ha, {w['_far'] * 1000:.0f} m from the road")
        print(area, len(found), "lakes", sum(len(r) for w in found for r in w["rings"]), "points")
        course["lakes"] = [{k: v for k, v in w.items() if k[0] != "_"} for w in found]
        path.write_text(json.dumps(course, separators=(",", ":"), ensure_ascii=False))
