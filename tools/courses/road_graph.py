"""Road-network routing over an Overture Maps (OpenStreetMap-derived) extract."""
import heapq
import math
from collections import defaultdict

import pyarrow.parquet as pq
import shapely

RIDEABLE = {
    "motorway", "trunk", "primary", "secondary", "tertiary",
    "unclassified", "residential", "living_street", "unknown", "service",
}
SERVICE_PENALTY = 4.0


def haversine(a, b):
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * 6371008.8 * math.asin(math.sqrt(h))


def path_length(points):
    return sum(haversine(a, b) for a, b in zip(points, points[1:]))


class RoadGraph:
    """Every vertex is a graph node, so a waypoint can snap mid-segment."""

    def __init__(self, parquet_path):
        self.edges = defaultdict(list)
        self.bridges = set()
        for row in pq.read_table(parquet_path).to_pylist():
            if row["subtype"] != "road" or row["class"] not in RIDEABLE:
                continue
            coords = list(shapely.from_wkb(row["geometry"]).coords)
            refs = sorted({r.get("ref") or "" for r in (row["routes"] or [])} - {""})
            name = (row["names"] or {}).get("primary") or ""
            label = name + (f" [{','.join(refs)}]" if refs else "")
            penalty = SERVICE_PENALTY if row["class"] == "service" else 1.0
            nodes = [(round(x, 7), round(y, 7)) for x, y, *_ in coords]
            spans = [f["between"] or [0, 1] for f in row.get("road_flags") or [] if "is_bridge" in f["values"]]
            whole, along = path_length(nodes) or 1, 0.0
            for a, b in zip(nodes, nodes[1:]):
                d = haversine(a, b)
                middle, along = (along + d / 2) / whole, along + d
                if any(lo <= middle <= hi for lo, hi in spans):
                    self.bridges |= {(a, b), (b, a)}
                self.edges[a].append((b, d * penalty, label))
                self.edges[b].append((a, d * penalty, label))

    def snap(self, lon, lat, road=None):
        """Nearest graph node, optionally only on roads whose label contains `road`."""
        best, best_d = None, float("inf")
        for node, out in self.edges.items():
            if road and not any(road in label for _, _, label in out):
                continue
            d = haversine((lon, lat), node)
            if d < best_d:
                best, best_d = node, d
        return best, best_d

    def route(self, start, goal, allow=lambda label: True):
        dist, prev = {start: 0.0}, {}
        heap = [(0.0, start)]
        while heap:
            d, node = heapq.heappop(heap)
            if node == goal:
                break
            if d > dist[node]:
                continue
            for nxt, w, label in self.edges[node]:
                if not allow(label):
                    continue
                nd = d + w
                if nd < dist.get(nxt, float("inf")):
                    dist[nxt] = nd
                    prev[nxt] = (node, label)
                    heapq.heappush(heap, (nd, nxt))
        if goal not in dist:
            raise ValueError(f"no road path {start} -> {goal}")
        path, labels, node = [goal], [], goal
        while node != start:
            node, label = prev[node]
            path.append(node)
            labels.append(label)
        return path[::-1], labels[::-1]
