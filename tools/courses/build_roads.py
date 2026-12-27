"""Build the connected roads in roads.py: real road geometry plus lidar elevation, one line per road.

Usage: python fetch_roads.py && python build_roads.py [area ids], then fetch_lakes.py and fetch_terrain.py with the same ids.
"""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from build_courses import HERE, OUT, STEP_M, close_gaps, fill_from_coarse, gaussian, resample, road_sections
from elevation import sample
from road_graph import RoadGraph, haversine
from roads import NETWORKS

SOURCES = {"usgs": "Elevation: USGS 3DEP.", "hrdem": "Elevation: HRDEM and MRDEM, Natural Resources Canada (Open Government Licence - Canada)."}
MEET = 150.0  # metres over which each road bends to the shared height of its junction


def rename(sections, names):
    out = []
    for s in sections:
        for old, new in names.items():
            s["name"] = re.sub(old, new, s["name"])
        if not out or out[-1]["name"] != s["name"]:
            out.append(s)
    if out:
        out[0]["d"] = 0
    return out


def fill_dips(z, half=4):
    """close_gaps for a road that goes on past both its ends, so that a slope there is no dip."""
    k = min(2 * half, len(z) - 1)
    return close_gaps(np.pad(z, k, mode="reflect", reflect_type="odd"), half)[k:-k]


def heights(spec, rid, a, b, path, labels):
    """One road with a height every STEP_M."""
    at, xy = resample(path, STEP_M)
    raw = sample(spec["elevation"], xy)
    if spec["elevation"] == "hrdem" and np.isnan(raw).any():
        raw, _ = fill_from_coarse(raw, xy)
    if np.isnan(raw).mean() > 0.05:
        raise SystemExit(f"{rid}: elevation is missing")
    ok = ~np.isnan(raw)
    return {"id": rid, "from": a, "to": b, "at": at, "xy": xy, "raw": fill_dips(np.interp(at, at[ok], raw[ok])),
            "roads": rename(road_sections(path, labels, min_m=min(250, at[-1] / 3)), spec["names"])}


def build(spec):
    graph = RoadGraph(HERE / "work" / f"{spec['area']}.parquet")
    at_node = {}
    for name, place in spec["junctions"].items():
        at_node[name], off = graph.snap(*place)
        if off > 5:
            raise SystemExit(f"{name} is {off:.0f} m from any road")
    circles = {name: ((lon, lat), radius) for name, (lon, lat, radius) in spec.get("circles", {}).items()}
    paths, taken = [], {}
    for rid, a, b, allowed in spec["roads"]:
        pattern = re.compile(allowed)
        path, labels = graph.route(at_node[a], at_node[b], lambda name: bool(pattern.search(name)))
        for end, name in ((0, a), (-1, b)):
            if name in circles:  # leave out the part on the roundabout and go to its middle
                middle, radius = circles[name]
                inside = [haversine(p, middle) < radius for p in path]
                if end == 0:
                    first = inside.index(False)
                    path, labels = [middle, *path[first:]], [labels[first], *labels[first:]]
                else:
                    last = len(path) - inside[::-1].index(False)
                    path, labels = [*path[:last], middle], [*labels[:last - 1], labels[last - 2]]
        for p in path[1:-1]:
            if p in taken or p in at_node.values():
                print(f"  ! {rid} runs through {taken.get(p, 'a junction')} at {p}")
            taken[p] = rid
        paths.append((rid, a, b, path, labels))
    with ThreadPoolExecutor(8) as pool:
        roads = list(pool.map(lambda road: heights(spec, *road), paths))
    # Roads that meet agree on the height of their junction.
    ends = {}
    for r in roads:
        near = gaussian(r["raw"], sigma=1.5, loop=False)
        ends.setdefault(r["from"], []).append(near[0])
        ends.setdefault(r["to"], []).append(near[-1])
    junctions = list(spec["junctions"])
    points, edges = [], []
    for r in roads:
        at, raw = r["at"], r["raw"]
        for end, name in ((0, r["from"]), (-1, r["to"])):
            reach = min(MEET, at[-1] / 2)
            raw = raw + (np.mean(ends[name]) - raw[end]) * np.clip(1 - np.abs(at - at[end]) / reach, 0, 1)
        z = gaussian(raw, sigma=min(2.5, len(raw) / 10), loop=False)
        grade = np.diff(z) / np.diff(at) * 100
        names = ", ".join(s["name"] for s in r["roads"])
        print(f"{r['id']:20} {at[-1] / 1000:6.2f} km  {grade.min():6.1f}% to {grade.max():5.1f}%  {names}")
        xy = r["xy"].copy()
        points += [[round(float(x), 6), round(float(y), 6), round(float(h), 2)] for (x, y), h in zip(xy, z)]
        edges.append({"id": r["id"], "from": junctions.index(r["from"]), "to": junctions.index(r["to"]), "n": len(z), "roads": r["roads"]})
    for name in junctions:
        n = sum((e["from"] == junctions.index(name)) + (e["to"] == junctions.index(name)) for e in edges)
        spread = max(ends[name]) - min(ends[name])
        if n == 2 or spread > 0.6:
            print(f"  {name}: {n} roads, heights differ by {spread:.2f} m")
    print(f"{len(edges)} roads, {len(junctions)} junctions, {sum(r['at'][-1] for r in roads) / 1000:.0f} km")
    file = {k: spec[k] for k in ("id", "name", "location")} | {
        "kind": "roads", "laps": 1, "theme": spec["theme"],
        "attribution": "Roads © OpenStreetMap contributors, Overture Maps Foundation (ODbL). " + SOURCES[spec["elevation"]] + " Woods and bare ground: © ESA WorldCover project 2021 (CC BY 4.0).",
        "network": {"junctions": junctions, "edges": edges, "starts": [{"name": n, "junction": junctions.index(j)} for n, j in spec["starts"]]},
        "points": points,
    }
    (OUT / f"{spec['id']}.json").write_text(json.dumps(file, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    for network in NETWORKS:
        if not sys.argv[1:] or network["id"] in sys.argv[1:]:
            build(network)
