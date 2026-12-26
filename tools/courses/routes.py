"""The bundled routes: which roads each one follows, and where its data comes from.

`area` names a box in AREAS. `kind` tells riders what to expect: "race" rides start with every lap
chosen, the others with one. `laps` is the most that can be ridden back to back, and only counts on
a loop. `wild` keeps invented houses and power lines away from places that have none.
"""
import sys

AREAS = {
    "lake-placid": (-74.05, 44.20, -73.60, 44.50),
    "mont-tremblant": (-74.90, 46.02, -74.35, 46.40),
    "presque-isle": (-80.20, 42.08, -80.04, 42.19),
    "mercer-island": (-122.27, 47.51, -122.19, 47.61),
    "old-la-honda": (-122.29, 37.34, -122.20, 37.42),
}

COURSES = [
    {
        "id": "ironman-lake-placid", "area": "lake-placid", "elevation": "usgs",
        "name": "Ironman Lake Placid", "location": "Lake Placid, New York, USA", "kind": "race", "laps": 2,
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
        "name": "Ironman Mont-Tremblant", "location": "Mont-Tremblant, Quebec, Canada", "kind": "race", "laps": 2,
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
    {
        "id": "presque-isle", "area": "presque-isle", "elevation": "usgs",
        "name": "Presque Isle Loop", "location": "Erie, Pennsylvania, USA", "kind": "flat", "laps": 10,
        "theme": "erie", "wild": True,
        "start": (-80.15434, 42.11375),
        "legs": [
            ((-80.12959, 42.15195), r"Peninsula", None),
            ((-80.0834, 42.16323), r"Fisher", None),
            ((-80.08326, 42.16501), r"Thompson", None),
            ((-80.15434, 42.11375), r"Peninsula|Thompson", None),
        ],
    },
    {
        "id": "mercer-island", "area": "mercer-island", "elevation": "usgs",
        "name": "Mercer Island Loop", "location": "Mercer Island, Washington, USA", "kind": "rolling", "laps": 10,
        "theme": "cascadia",
        "start": (-122.24305, 47.59413),
        "legs": [
            ((-122.21275, 47.57818), r"North Mercer|76th|26th|^$", None),
            ((-122.22676, 47.52597), r"East Mercer|North Mercer|36th|^$", None),
            ((-122.24501, 47.59469), r"West Mercer|67th", None),
            ((-122.24305, 47.59413), r"North Mercer|72nd|Roanoke|Southeast 22", None),
        ],
    },
    {
        "id": "old-la-honda", "area": "old-la-honda", "elevation": "usgs",
        "name": "Old La Honda Road", "location": "Woodside, California, USA", "kind": "climb", "laps": 1,
        "theme": "redwood", "wild": True,
        "start": (-122.24647, 37.39593),
        "legs": [((-122.25255, 37.37188), r"Old La Honda", None)],
    },
    {
        "id": "whiteface-mountain", "area": "lake-placid", "elevation": "usgs",
        "name": "Whiteface Mountain Climb", "location": "Wilmington, New York, USA", "kind": "climb", "laps": 1,
        "theme": "boreal", "wild": True,
        "start": (-73.82231, 44.38984),
        "legs": [((-73.90641, 44.36727), r"Whiteface Mountain", None)],
    },
    {
        "id": "mirror-lake", "area": "lake-placid", "elevation": "usgs",
        "name": "Mirror Lake Loop", "location": "Lake Placid, New York, USA", "kind": "rolling", "laps": 20,
        "theme": "adirondack",
        "start": (-73.98296, 44.28233),
        "legs": [
            ((-73.97446, 44.29364), r"Mirror Lake", None),
            ((-73.98512, 44.29164), r"Mirror Lake", None),
            ((-73.98296, 44.28233), r"Main Street", None),
        ],
    },
    {
        "id": "river-road", "area": "lake-placid", "elevation": "usgs",
        "name": "River Road Loop", "location": "Lake Placid, New York, USA", "kind": "rolling", "laps": 10,
        "theme": "adirondack",
        "start": (-73.96184, 44.25641),
        "legs": [
            ((-73.92875, 44.30011), r"River Road", None),
            ((-73.96184, 44.25641), r"86|73|Main Street|Sentinel|Cascade", None),
        ],
    },
    {
        "id": "jay-loop", "area": "lake-placid", "elevation": "usgs",
        "name": "Wilmington and Jay Loop", "location": "Wilmington, New York, USA", "kind": "rolling", "laps": 10,
        "theme": "adirondack",
        "start": (-73.81542, 44.38854),
        "legs": [
            ((-73.77568, 44.3361), r"Springfield", None),
            ((-73.7277, 44.3753), r"9N", None),
            ((-73.81542, 44.38854), r"\[86\]", None),
        ],
    },
    {
        "id": "tremblant-village", "area": "mont-tremblant", "elevation": "hrdem",
        "name": "Tremblant Village Loop", "location": "Mont-Tremblant, Quebec, Canada", "kind": "rolling", "laps": 10,
        "theme": "laurentian",
        "start": (-74.5941, 46.2069),
        "legs": [
            ((-74.6137, 46.1332), r"Ryan|327|^$", None),
            ((-74.5985, 46.1187), r"117|^$|Jovite", None),
            ((-74.5941, 46.2069), r"Jovite|Labelle|Village|327|^$", None),
        ],
    },
    {
        "id": "chemin-duplessis", "area": "mont-tremblant", "elevation": "hrdem",
        "name": "Chemin Duplessis", "location": "Mont-Tremblant, Quebec, Canada", "kind": "rolling", "laps": 10,
        "theme": "laurentian",
        "start": (-74.5941, 46.2069),
        "legs": [
            ((-74.48754, 46.22412), r"Duplessis|^$", "Lac-Superieur turnaround"),
            ((-74.5941, 46.2069), r"Duplessis|^$", None),
        ],
    },
]


def chosen():
    """The routes named on the command line, or all of them."""
    names = sys.argv[1:]
    unknown = set(names) - {c["id"] for c in COURSES}
    if unknown:
        raise SystemExit(f"unknown route: {', '.join(sorted(unknown))}")
    return [c for c in COURSES if not names or c["id"] in names]
