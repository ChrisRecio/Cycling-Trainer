"""Build the bundled race courses: real road geometry plus lidar elevation.

Usage: python fetch_roads.py && python build_courses.py
Each leg routes along the named roads only, so a shortcut can't sneak in.
"""
import json
import pathlib
import re

import numpy as np

from elevation import sample
from road_graph import RoadGraph, haversine, path_length

HERE = pathlib.Path(__file__).parent
OUT = HERE.parents[1] / "courses"
STEP_M = 15.0

COURSES = [
    {
        "id": "ironman-lake-placid", "area": "lake-placid", "elevation": "usgs",
        "name": "Ironman Lake Placid", "location": "Lake Placid, New York, USA", "laps": 2,
        "theme": "adirondack",
        # (lon, lat), roads allowed on the way there, optional marker
        "start": (-73.98382, 44.28159),
        "legs": [
            ((-73.90829, 44.22621), r"Colden|Mill Pond|South Main|Sentinel|Cascade Road", None),
            ((-73.91914, 44.22271), r"Bobsled Run", "Bobsled Run turnaround"),
            ((-73.90829, 44.22621), r"Bobsled Run", None),
            ((-73.7921, 44.2561), r"\[73|73\]|,73", None),
            ((-73.7277, 44.3753), r"9N", None),
            ((-73.7806, 44.3924), r"\[86\]", None),
            ((-73.7826, 44.4032), r"Bilhuber", None),
            ((-73.7423, 44.4586), r"Ha[sz]elton", "Haselton Road turnaround"),
            ((-73.8154, 44.3885), r"Ha[sz]elton|Black Brook", None),
            ((-73.9817, 44.2810), r"\[86\]|,86", "Main Street turnaround"),
            ((-73.9706, 44.2890), r"86|Cobble Hill|Northwood", None),
            ((-73.9745, 44.2936), r"Northwood", None),
            ((-73.9851, 44.2916), r"Mirror Lake Drive", None),
            ((-73.98419, 44.28351), r"Main Street", None),
            ((-73.98382, 44.28159), r"Cummings|School Street", None),
        ],
    },
    {
        "id": "ironman-mont-tremblant", "area": "mont-tremblant", "elevation": "hrdem",
        "name": "Ironman Mont-Tremblant", "location": "Mont-Tremblant, Quebec, Canada", "laps": 2,
        "theme": "laurentian",
        "start": (-74.58989, 46.20787),
        "legs": [
            ((-74.6137, 46.1332), r"Deslauriers|Duplessis|Ryan|327|^$", None),
            ((-74.7496, 46.2789), r"117|^$|Ryan", "Labelle turnaround"),
            ((-74.6137, 46.1332), r"117|^$|Ryan", None),
            ((-74.5985, 46.1187), r"117|^$|Jovite", "Saint-Jovite turnaround"),
            ((-74.6137, 46.1332), r"117|^$|Jovite|Ryan", None),
            ((-74.5941, 46.2069), r"Ryan|327|^$", None),
            ((-74.5154, 46.2088), r"Duplessis|^$", "Lac-Superieur turnaround"),
            ((-74.58989, 46.20787), r"Duplessis|Deslauriers", None),
        ],
    },
]


def resample(points, step):
    cum = np.concatenate([[0], np.cumsum([haversine(a, b) for a, b in zip(points, points[1:])])])
    n = max(1, round(cum[-1] / step))
    at = np.linspace(0, cum[-1], n + 1)
    lon, lat = np.asarray(points).T
    return at, np.stack([np.interp(at, cum, lon), np.interp(at, cum, lat)], 1)


def close_gaps(z, half):
    """Morphological closing: fills dips narrower than the window, where bare-earth
    models drop to the river under a bridge."""
    pad = np.pad(z, half, mode="edge")
    view = np.lib.stride_tricks.sliding_window_view
    dilated = view(pad, 2 * half + 1).max(1)
    return view(np.pad(dilated, half, mode="edge"), 2 * half + 1).min(1)


def gaussian(z, sigma):
    """Smooth a closed lap, reading across the lap line so both ends agree."""
    r = int(4 * sigma)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    return np.convolve(np.pad(z[:-1], (r, r + 1), mode="wrap"), k / k.sum(), mode="valid")


def road_sections(points, labels, min_m=250):
    """Where each named road starts, ignoring slivers such as junction links."""
    sections, d = [], 0.0
    for a, b, label in zip(points, points[1:], labels):
        name = re.sub(r"\s*\[.*", "", label)
        if name:
            if not sections or sections[-1]["name"] != name:
                sections.append({"name": name, "d": round(d), "len": 0.0})
            sections[-1]["len"] += haversine(a, b)
        d += haversine(a, b)
    kept = []
    for s in sections:
        if s.pop("len") >= min_m and (not kept or kept[-1]["name"] != s["name"]):
            kept.append(s)
    return kept


def build(spec):
    graph = RoadGraph(HERE / "work" / f"{spec['area']}.parquet")
    node, off = graph.snap(*spec["start"])
    points, road_labels, markers = [node], [], []
    print(f"\n{spec['name']}: start snapped {off:.0f} m")
    for target, allowed, marker in spec["legs"]:
        pattern = re.compile(allowed)
        goal, off = graph.snap(*target)
        path, labels = graph.route(points[-1], goal, lambda name: bool(pattern.search(name)))
        points += path[1:]
        road_labels += labels
        total = path_length(points)
        print(f"  {total / 1000:7.2f} km {total / 1609.344:6.2f} mi  snap {off:3.0f} m  "
              f"{marker or ''}  via {', '.join(dict.fromkeys(labels))}")
        if marker:
            markers.append({"name": marker, "d": round(total)})
    at, xy = resample(points, STEP_M)
    raw = sample(spec["elevation"], xy)
    missing = np.isnan(raw)
    if missing.mean() > 0.02:
        raise SystemExit(f"{missing.mean():.1%} of the elevation samples are missing")
    raw = np.interp(at, at[~missing], raw[~missing])
    z = gaussian(close_gaps(raw, half=4), sigma=2.5)
    grade = np.diff(z) / np.diff(at) * 100
    print(f"  lap {at[-1] / 1000:.2f} km, gain {np.clip(np.diff(z), 0, None).sum():.0f} m, "
          f"grade {grade.min():.1f}% to {grade.max():.1f}%, "
          f"height {z.min():.0f}-{z.max():.0f} m, missing {missing.sum()}")
    OUT.mkdir(exist_ok=True)
    course = {k: spec[k] for k in ("id", "name", "location", "laps", "theme")}
    course["attribution"] = "Roads © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Elevation: " + (
        "USGS 3DEP." if spec["elevation"] == "usgs"
        else "HRDEM, Natural Resources Canada (Open Government Licence - Canada).")
    course["markers"] = markers
    course["roads"] = road_sections(points, road_labels)
    course["points"] = [[round(float(x), 6), round(float(y), 6), round(float(h), 2)]
                        for (x, y), h in zip(xy, z)]
    (OUT / f"{spec['id']}.json").write_text(
        json.dumps(course, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    for course_spec in COURSES:
        build(course_spec)
