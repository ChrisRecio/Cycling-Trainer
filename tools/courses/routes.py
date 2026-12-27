"""The bundled routes: which roads each one follows, and where its data comes from.

`area` names a box in AREAS. `kind` tells riders what to expect: "race" rides start with every lap
chosen, the others with one. `laps` is the most that can be ridden back to back, and only counts on
a loop. `bridges` carries the road straight across
its bridges, for courses with long ones over deep valleys. `wild` keeps invented houses and power lines away from places that have none.
"""
import sys

from roads import NETWORKS

AREAS = {
    "lake-placid": (-74.05, 44.20, -73.60, 44.50),
    "mont-tremblant": (-74.90, 46.02, -74.35, 46.40),
    "presque-isle": (-80.20, 42.08, -80.04, 42.19),
    "mercer-island": (-122.27, 47.51, -122.19, 47.61),
    "old-la-honda": (-122.29, 37.34, -122.20, 37.42),
    "kona": (-156.10, 19.58, -155.75, 20.30),
    "coeur-dalene": (-117.05, 47.38, -116.60, 47.75),
    "mount-washington": (-71.32, 44.24, -71.20, 44.32),
    "mount-diablo": (-122.02, 37.80, -121.88, 37.92),
    "lookout-mountain": (-105.28, 39.71, -105.20, 39.76),
    "vancouver": (-123.25, 49.27, -123.08, 49.42),
    "acadia": (-68.33, 44.27, -68.15, 44.44),
    "gatineau": (-76.05, 45.42, -75.70, 45.60),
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
    {
        "id": "ironman-kona", "area": "kona", "elevation": "usgs",
        "name": "Ironman World Championship", "location": "Kailua-Kona, Hawaii, USA", "kind": "race", "laps": 1,
        "theme": "lava", "wild": True,
        "start": (-155.99703, 19.6407),
        "legs": [
            ((-156.0054, 19.64319), r"Palani|Kuakini", None),
            ((-156.00239, 19.65108), r"Makala", None),
            ((-155.99364, 19.64643), r"humanu", None),
            ((-155.99615, 19.64185), r"Palani", None),
            ((-155.974276, 19.618197), r"Kuakini|^$", "Kuakini Highway turnaround"),
            ((-155.99615, 19.64185), r"Kuakini|^$", None),
            ((-155.99364, 19.64643), r"Palani", None),
            ((-155.81295, 20.02274), r"humanu|^$", None),
            ((-155.83053, 20.23802), r"Akoni|Kawaihae", "Hawi turnaround"),
            ((-155.81295, 20.02274), r"Akoni|Kawaihae", None),
            ((-156.00239, 19.65108), r"humanu|^$", None),
            ((-156.0054, 19.64319), r"Makala", None),
            ((-155.99703, 19.6407), r"Palani|Kuakini", None),
        ],
    },
    {
        "id": "ironman-coeur-dalene", "area": "coeur-dalene", "elevation": "usgs",
        "name": "Ironman Coeur d'Alene", "location": "Coeur d'Alene, Idaho, USA", "kind": "race", "laps": 2,
        "theme": "boreal", "bridges": True,
        "start": (-116.78560, 47.67355),
        "legs": [
            ((-116.6893, 47.6300), r"Sherman|Coeur d'Alene Lake|^$", "Higgins Point turnaround"),
            ((-116.78560, 47.67355), r"Sherman|Coeur d'Alene Lake|^$", None),
            ((-116.9990141, 47.4592567), r"Northwest|95|Sherman|^$", "Highway 95 turnaround"),
            ((-116.78560, 47.67355), r"Northwest|95|Sherman|^$", None),
        ],
    },
    {
        "id": "mount-washington", "area": "mount-washington", "elevation": "usgs",
        "name": "Mount Washington Auto Road", "location": "Gorham, New Hampshire, USA", "kind": "climb", "laps": 1,
        "theme": "boreal", "wild": True,
        "start": (-71.22489, 44.28942),
        "legs": [((-71.30329, 44.26935), r"Auto Road", None)],
    },
    {
        "id": "mount-diablo", "area": "mount-diablo", "elevation": "usgs",
        "name": "Mount Diablo", "location": "Danville, California, USA", "kind": "climb", "laps": 1,
        "theme": "golden", "wild": True,
        "start": (-121.9520, 37.8319),
        "legs": [
            ((-121.93222, 37.86686), r"Scenic|South Gate", None),
            ((-121.9143, 37.8815), r"Summit Road|^$", None),
        ],
    },
    {
        "id": "lookout-mountain", "area": "lookout-mountain", "elevation": "usgs",
        "name": "Lookout Mountain", "location": "Golden, Colorado, USA", "kind": "climb", "laps": 1,
        "theme": "foothills", "wild": True,
        "start": (-105.22851, 39.74232),
        "legs": [((-105.2400, 39.7325), r"Lookout Mountain Road", None)],
    },
    {
        "id": "cypress-mountain", "area": "vancouver", "elevation": "hrdem",
        "name": "Cypress Mountain", "location": "West Vancouver, British Columbia, Canada", "kind": "climb", "laps": 1,
        "theme": "cascadia", "wild": True,
        "start": (-123.2184712, 49.3494005),
        "legs": [((-123.20077, 49.39276), r"Cypress Bowl Road", None)],
    },
    {
        "id": "stanley-park", "area": "vancouver", "elevation": "hrdem",
        "name": "Stanley Park Loop", "location": "Vancouver, British Columbia, Canada", "kind": "rolling", "laps": 10,
        "theme": "cascadia", "wild": True,
        "start": (-123.13086, 49.29785),
        "legs": [
            ((-123.12913, 49.30257), r"Stanley Park Drive", None),
            ((-123.14927, 49.31052), r"Stanley Park Drive", None),
            ((-123.15337, 49.29744), r"Stanley Park Drive", None),
            ((-123.13086, 49.29785), r"Stanley Park Drive|Lagoon|^$", None),
        ],
    },
    {
        "id": "acadia", "area": "acadia", "elevation": "usgs",
        "name": "Acadia Park Loop", "location": "Bar Harbor, Maine, USA", "kind": "rolling", "laps": 5,
        "theme": "boreal", "wild": True,
        "start": (-68.23388, 44.37503),
        "legs": [
            ((-68.20378, 44.36244), r"Park Loop", None),
            ((-68.19143, 44.31413), r"Park Loop", None),
            ((-68.2472, 44.31347), r"Park Loop", None),
            ((-68.23851, 44.36883), r"Park Loop", None),
            ((-68.23388, 44.37503), r"Park Loop", None),
        ],
    },
    {
        "id": "gatineau-park", "area": "gatineau", "elevation": "hrdem",
        "name": "Gatineau Park and Champlain Lookout", "location": "Gatineau, Quebec, Canada", "kind": "rolling", "laps": 5,
        "theme": "laurentian", "wild": True,
        "start": (-75.7437954, 45.422069),
        "legs": [
            ((-75.82858, 45.47159), r"Promenade de la Gatineau", None),
            ((-75.88639, 45.5029), r"Promenade de la Gatineau|Lac-Meech|Dunlop|Lac-Fortune", None),
            ((-75.9128, 45.5085), r"Promenade Champlain", "Champlain Lookout"),
            ((-75.82858, 45.47159), r"Promenade Champlain", None),
            ((-75.7437954, 45.422069), r"Promenade de la Gatineau", None),
        ],
    },
]


def chosen(roads=False):
    """The routes named on the command line, or all of them; with `roads` also the connected roads in roads.py."""
    known = COURSES + (NETWORKS if roads else [])
    names = sys.argv[1:]
    unknown = set(names) - {c["id"] for c in known}
    if unknown:
        raise SystemExit(f"unknown route: {', '.join(sorted(unknown))}")
    return [c for c in known if not names or c["id"] in names]
