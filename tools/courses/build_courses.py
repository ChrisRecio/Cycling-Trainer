"""Build the bundled courses in routes.py: real road geometry plus lidar elevation.

Usage: python fetch_roads.py && python build_courses.py [route ids]
Each leg routes along the named roads only, so a shortcut can't sneak in.
"""
import json
import pathlib
import re

import numpy as np

from elevation import sample
from road_graph import RoadGraph, haversine, path_length
from routes import chosen

HERE = pathlib.Path(__file__).parent
OUT = HERE.parents[1] / "courses"
STEP_M = 15.0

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


def gaussian(z, sigma, loop):
    """Smooth the heights. A closed lap is read across the lap line, so both ends agree."""
    r = int(4 * sigma)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    # Mirroring through the end point keeps the slope of a climb right up to its ends.
    padded = np.pad(z[:-1], (r, r + 1), mode="wrap") if loop else np.pad(z, r, mode="reflect", reflect_type="odd")
    return np.convolve(padded, k / k.sum(), mode="valid")


def fill_from_coarse(raw, xy):
    """Fill places without lidar from the national 30 m model, shifted to meet the lidar at both ends.
    Also returns how much each spot relies on it, because it needs more smoothing."""
    missing = np.isnan(raw)
    national = sample("mrdem", xy)
    where = np.arange(len(raw))
    shift = np.interp(where, where[~missing], (raw - national)[~missing])
    share = np.convolve(np.pad(missing.astype(float), 10, mode="edge"), np.ones(21) / 21, mode="valid")
    print(f"  {missing.mean():.0%} from the 30 m model, which is off by {np.nanstd(raw - national):.1f} m where both exist")
    return np.where(missing, national + shift, raw), np.clip(share * 2, 0, 1)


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
    raw, coarse = sample(spec["elevation"], xy), None
    if spec["elevation"] == "hrdem" and np.isnan(raw).any():
        raw, coarse = fill_from_coarse(raw, xy)
    if spec.get("bridges"):
        # Bare-earth heights drop to the valley floor, so keep only the ground at both ends.
        cum = np.concatenate([[0], np.cumsum([haversine(a, b) for a, b in zip(points, points[1:])])])
        for i, edge in enumerate(zip(points, points[1:])):
            if edge in graph.bridges:
                raw[(at > cum[i] - 25) & (at < cum[i + 1] + 25)] = np.nan
    missing = np.isnan(raw)
    if missing.mean() > 0.05:
        raise SystemExit(f"{missing.mean():.1%} of the elevation samples are missing")
    raw = np.interp(at, at[~missing], raw[~missing])
    z = gaussian(close_gaps(raw, half=4), sigma=2.5, loop=points[0] == points[-1])
    if coarse is not None:
        z = np.where(coarse > 0, z * (1 - coarse) + gaussian(raw, sigma=9, loop=points[0] == points[-1]) * coarse, z)
    grade = np.diff(z) / np.diff(at) * 100
    print(f"  lap {at[-1] / 1000:.2f} km, gain {np.clip(np.diff(z), 0, None).sum():.0f} m, "
          f"grade {grade.min():.1f}% to {grade.max():.1f}%, "
          f"height {z.min():.0f}-{z.max():.0f} m, missing {missing.sum()}")
    OUT.mkdir(exist_ok=True)
    course = {k: spec[k] for k in ("id", "name", "location", "kind", "laps", "theme", "wild") if k in spec}
    course["attribution"] = "Roads © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Elevation: " + (
        "USGS 3DEP." if spec["elevation"] == "usgs"
        else "HRDEM and MRDEM, Natural Resources Canada (Open Government Licence - Canada).") + (
        " Woods and bare ground: © ESA WorldCover project 2021 (CC BY 4.0).")
    course["markers"] = markers
    course["roads"] = road_sections(points, road_labels)
    course["points"] = [[round(float(x), 6), round(float(y), 6), round(float(h), 2)]
                        for (x, y), h in zip(xy, z)]
    (OUT / f"{spec['id']}.json").write_text(
        json.dumps(course, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    for course_spec in chosen():
        build(course_spec)
