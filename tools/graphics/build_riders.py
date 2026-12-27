"""Build the ride's cyclists from MakeHuman's CC0 body: posed on a road bike, dressed in cycling kit.

Usage: python build_riders.py <ara3d-data package>/assets
Writes src/renderer/public/world/rider-{m,f}.pack and their textures.
"""
import pathlib
import sys

import numpy as np
from PIL import Image, ImageFilter

from pack import read_pack, write_pack

SRC = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(__file__).resolve().parents[2] / "src/renderer/public/world"
SIZE = 2048

# Bike contact points, metres. X forward, Y up, Z to the rider's right. Shared with bike.ts.
BB = np.array([0.0, 0.275])
CRANK = 0.1725
HOOD = np.array([0.555, 1.0, 0.205])
SADDLE = np.array([-0.215, 0.985])
PEDAL_Z = 0.115
PAD = np.array([0.465, 1.022, 0.088])    # elbow on the aero bars' arm pad
GRIP = np.array([0.768, 1.052, 0.074])   # hand at the end of the aero bars, just outside them

# How far each finger bends at its three joints: the first rests on the brake lever, the last holds the hood.
CURL = {2: (30, 34, 22), 3: (44, 48, 30), 4: (52, 54, 34), 5: (54, 54, 34)}

# Lean of each part of the spine. The head keeps its angle, so helmet and glasses only have to move with it.
SPINE = {"pelvis": -26, "lumbar": -37, "thorax": -54, "chest": -65, "neck": -42, "neck2": -25, "head": -11}
TUCK = {"pelvis": -44, "lumbar": -58, "thorax": -72, "chest": -77, "neck": -52, "neck2": -26, "head": -9}
# Parts that move by themselves in the ride, each hanging from the one named after it. src/renderer/world/riderMotion.ts moves them.
PARENTS = {"pelvis": None, "lumbar": "pelvis", "thorax": "lumbar", "chest": "thorax", "neck": "chest", "neck2": "neck", "head": "neck2"}
for _s in "LR":
    PARENTS |= {"clav" + _s: "chest", "uarm" + _s: "clav" + _s, "farm" + _s: "uarm" + _s, "hand" + _s: "farm" + _s}
BONES = [*PARENTS, *(p + s for s in "LR" for p in ("thigh", "shin", "foot"))]

BODIES = {
    "m": {
        "targets": {"macrodetails/caucasian-male-young": 1.0,
                    "macrodetails/universal-male-young-averagemuscle-averageweight": 0.35,
                    "macrodetails/universal-male-young-averagemuscle-minweight": 0.35,
                    "macrodetails/universal-male-young-maxmuscle-minweight": 0.3},
        "skin": "skin_young_caucasian_male", "height": 1.775, "hair": (52, 38, 28),
    },
    "f": {
        "targets": {"macrodetails/caucasian-female-young": 1.0,
                    "macrodetails/universal-female-young-averagemuscle-averageweight": 0.45,
                    "macrodetails/universal-female-young-averagemuscle-minweight": 0.35,
                    "macrodetails/universal-female-young-maxmuscle-minweight": 0.2},
        "skin": "skin_young_caucasian_female", "height": 1.755, "hair": (88, 58, 34),
    },
}


def rot_z(deg):
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg))
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def unit(v):
    return v / np.linalg.norm(v)


def align(a, b):
    """Smallest rotation that turns direction a into b."""
    a, b = unit(a), unit(b)
    v, c = np.cross(a, b), a @ b
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def frame(x, z):
    """Orthonormal axes with X along x and Z as near to z as possible."""
    x = unit(x)
    y = unit(np.cross(z, x))
    return np.stack([x, y, np.cross(x, y)], 1)


def about(axis, deg):
    a = unit(axis)
    k = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    t = np.radians(deg)
    return np.eye(3) + np.sin(t) * k + (1 - np.cos(t)) * k @ k


def quat(r):
    """A rotation matrix as x, y, z, w, for turns of less than half a circle."""
    w = np.sqrt(max(1e-9, 1 + np.trace(r))) / 2
    return [float(v) for v in (np.array([r[2, 1] - r[1, 2], r[0, 2] - r[2, 0], r[1, 0] - r[0, 1]]) / (4 * w))] + [float(w)]


def part_of(name):
    side = name[-1] if name[-2:] in (".L", ".R") else ""
    n = name[:-2] if side else name
    if n in ("root", "pelvis"): return "pelvis"
    if n in ("spine05", "spine04"): return "lumbar"
    if n in ("spine03", "spine02"): return "thorax"
    if n in ("spine01", "breast"): return "chest"
    if n in ("clavicle", "shoulder01"): return "clav" + side
    if n.startswith("upperarm"): return "uarm" + side
    if n.startswith("lowerarm"): return "farm" + side
    if n == "wrist" or n.startswith("metacarpal"): return "hand" + side
    if n.startswith("finger"): return n + side
    if n.startswith("upperleg"): return "thigh" + side
    if n.startswith("lowerleg"): return "shin" + side
    if n == "foot" or n.startswith("toe"): return "foot" + side
    if n in ("neck01", "neck02"): return "neck"
    if n == "neck03": return "neck2"
    return "head"


def two_bone(a, c, l1, l2, pole):
    """Middle joint between a and c, bent towards pole."""
    d = c - a
    dist = min(np.linalg.norm(d), l1 + l2 - 1e-3)
    u = unit(d)
    along = (l1 ** 2 - l2 ** 2 + dist ** 2) / (2 * dist)
    side = unit(pole - (pole @ u) * u)
    return a + u * along + side * np.sqrt(max(0, l1 ** 2 - along ** 2))


def noise3(p, seed):
    """Smooth value noise on points."""
    rng = np.random.default_rng(seed)
    table = rng.random(4096)
    i = np.floor(p).astype(np.int64)
    f = p - i
    f = f * f * (3 - 2 * f)
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                h = ((i[..., 0] + a) * 73856093 ^ (i[..., 1] + b) * 19349663 ^ (i[..., 2] + c) * 83492791) & 4095
                w = (f[..., 0] if a else 1 - f[..., 0]) * (f[..., 1] if b else 1 - f[..., 1]) * (f[..., 2] if c else 1 - f[..., 2])
                out = out + table[h] * w
    return out


def step(edge0, edge1, x):
    t = np.clip((x - edge0) / (edge1 - edge0), 0, 1)
    return t * t * (3 - 2 * t)


def build(key, spec, meta, base, tmeta, tdata):
    pos = base["positions"].reshape(-1, 3).astype(np.float64)
    for name, w in spec["targets"].items():
        start, count, scale = tmeta["targets"][name]
        cut = slice(start, start + count)
        idx = np.cumsum(tdata["idx"][cut].astype(np.int64))
        for axis, k in enumerate("xyz"):
            v = (tdata[k + "lo"][cut].astype(np.uint16) | (tdata[k + "hi"][cut].astype(np.uint16) << 8)).astype(np.int16)
            v = np.cumsum(v, dtype=np.int64).astype(np.int16)  # stored as steps from one vertex to the next
            np.add.at(pos[:, axis], idx, v * scale * w)
    # MakeHuman faces +Z with its left at +X, in decimetres.
    pos = np.stack([pos[:, 2], pos[:, 1], -pos[:, 0]], 1)
    body = 13380
    k = spec["height"] / (pos[:body, 1].max() - pos[:body, 1].min())
    pos *= k
    joint = lambda n, end="head": pos[meta["joints"][f"{n}____{end}"]].mean(0)

    parts = sorted({part_of(b["name"]) for b in meta["bones"]})
    pid = {p: i for i, p in enumerate(parts)}
    bone_part = np.array([pid[part_of(b["name"])] for b in meta["bones"]])
    W = np.zeros((body, len(parts)))
    for v in range(body):
        s, e = base["wOff"][v], base["wOff"][v + 1]
        np.add.at(W[v], bone_part[base["wBone"][s:e]], base["wVal"][s:e])
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)

    # ---- kit fields, measured on the standing body ----
    P = pos[:body]
    main = np.array([parts[i] for i in W.argmax(1)])
    sleeve = np.full(body, -1.0)
    leg = np.full(body, -1.0)
    finger = np.zeros(body)
    for s in "LR":
        def along(a, b, q):
            return ((q - a) @ (b - a)) / ((b - a) @ (b - a))
        sh, el, wr = joint(f"upperarm01.{s}"), joint(f"lowerarm01.{s}"), joint(f"wrist.{s}")
        m = np.isin(main, [f"uarm{s}", f"clav{s}"])
        sleeve[m] = along(sh, el, P[m])
        m = main == f"farm{s}"
        sleeve[m] = 1 + along(el, wr, P[m])
        m = np.array([(x == f"hand{s}" or (x.startswith("finger") and x.endswith(s))) for x in main])
        sleeve[m] = 2.2
        tips = joint(f"finger3-1.{s}")
        finger[m] = along(wr, tips, P[m])
        hip, kn, an = joint(f"upperleg01.{s}"), joint(f"lowerleg01.{s}"), joint(f"foot.{s}")
        m = main == f"thigh{s}"
        leg[m] = along(hip, kn, P[m])
        m = main == f"shin{s}"
        leg[m] = 1 + along(kn, an, P[m])
        leg[main == f"foot{s}"] = 2.6
    neck_base = joint("neck01")
    hip_y = joint("upperleg01.L")[1]
    collar = P[:, 1] - neck_base[1] - 0.012 + 0.35 * (P[:, 0] - neck_base[0])
    collar[np.isin(main, ["head", "neck2"])] = 0.2
    limb = np.array([x[:-1] in ("farm", "hand", "thigh", "shin", "foot") or x.startswith("finger") for x in main])
    collar[limb] = -1
    waist = P[:, 1] - (hip_y + 0.075)
    waist[(sleeve > -0.9)] = 1
    waist[np.isin(main, ["thighL", "thighR", "shinL", "shinR", "footL", "footR"])] = -1
    skull = joint("head")

    is_shoe = leg > 2.3
    is_cloth_top = (waist > 0) & (collar < 0) & (sleeve < 0.82)
    is_short = (waist <= 0) & (leg < 0.74)

    # ---- faces ----
    quads = base["faceVerts"].reshape(-1, 4).astype(np.int64)
    quv = base["faceUVs"].reshape(-1, 4).astype(np.int64)
    keep = np.isin(base["regions"][quads[:, 0]], [255], invert=True) & (quads.max(1) < body)
    quads, quv = quads[keep], quv[keep]

    # ---- smooth the feet into shoes and the torso into cloth ----
    n = body
    edges = np.concatenate([quads[:, [0, 1]], quads[:, [1, 2]], quads[:, [2, 3]], quads[:, [3, 0]]])
    edges = np.unique(np.sort(edges, 1), axis=0)
    deg = np.bincount(edges.ravel(), minlength=n)
    shaped = P.copy()

    def relax(mask, rounds, amount):
        nonlocal shaped
        for _ in range(rounds):
            acc = np.zeros_like(shaped)
            np.add.at(acc, edges[:, 0], shaped[edges[:, 1]])
            np.add.at(acc, edges[:, 1], shaped[edges[:, 0]])
            avg = acc / np.maximum(deg, 1)[:, None]
            shaped = np.where(mask[:, None] & (deg > 0)[:, None], shaped + (avg - shaped) * amount, shaped)

    for s, side in (("L", -1), ("R", 1)):
        heel, toe = joint(f"foot.{s}"), joint(f"toe3-1.{s}")
        ahead = unit((toe - heel) * [1, 0, 1])
        across = np.array([-ahead[2], 0, ahead[0]])
        m = is_shoe & (P[:, 2] * side > 0)
        sole = P[m, 1].min()
        q = P[m] - [heel[0], sole, heel[2]]
        a, c, h = q @ ahead, q @ across, q[:, 1]
        a0, a1 = a.min() - 0.006, a.max() + 0.004
        t = np.clip((a - a0) / (a1 - a0), 0, 1)
        mid = np.interp(t, [0, 0.5, 0.75, 1], [0, 0.0, -0.002 * side, -0.006 * side])
        wide = np.interp(t, [0, 0.04, 0.15, 0.4, 0.68, 0.85, 0.95, 1], [0.004, 0.024, 0.034, 0.036, 0.047, 0.041, 0.026, 0.004])
        tall = np.interp(t, [0, 0.06, 0.25, 0.45, 0.7, 0.9, 1], [0.075, 0.11, 0.11, 0.09, 0.062, 0.046, 0.026])
        c0 = np.interp(t, [0, 0.3, 0.75, 1], [c[(t < 0.2)].mean(), c[(t > 0.2) & (t < 0.4)].mean(), c[(t > 0.65) & (t < 0.85)].mean(), c[t > 0.9].mean()]) + mid
        ang = np.arctan2((h - tall / 2) / (tall / 2), (c - c0) / wide)
        k = 1 / (np.abs(np.cos(ang)) ** 2.8 + np.abs(np.sin(ang)) ** 2.8) ** (1 / 2.8)
        new = np.stack([a, c0 + wide * k * np.cos(ang), tall / 2 + tall / 2 * k * np.sin(ang)], 1)
        up = step(0.105, 0.075, h)[:, None]  # keep the ankle itself
        old = np.stack([a, c, h], 1)
        new = old + (new - old) * up
        shaped[m] = [heel[0], sole, heel[2]] + new[:, :1] * ahead + new[:, 1:2] * across + new[:, 2:] * [0, 1, 0]
    relax(is_shoe, 12, 0.5)
    relax(is_cloth_top, 7, 0.5)
    relax(is_short & (leg < 0.12), 5, 0.5)

    def normals(p):
        q = quads
        fn = np.cross(p[q[:, 2]] - p[q[:, 0]], p[q[:, 3]] - p[q[:, 1]])
        nn = np.zeros_like(p)
        for c in range(4):
            np.add.at(nn, q[:, c], fn)
        return nn / np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-12)

    grow = np.zeros(body)
    grow[is_cloth_top] = 0.007
    grow[is_short] = 0.0035
    grow[is_shoe] = 0.004
    grow[(leg > 1.62) & (leg < 2.3)] = 0.0025
    # Rear pockets, loaded with food.
    lower_back = joint("spine04")
    pocket = is_cloth_top & (P[:, 0] < lower_back[0] - 0.02) & (sleeve < 0)
    grow[pocket] += 0.017 * step(0.13, 0.05, np.abs(P[pocket, 1] - (hip_y + 0.17))) * step(0.15, 0.09, np.abs(P[pocket, 2]))
    shaped = shaped + normals(shaped) * grow[:, None]

    # ---- pose ----
    ANKLE = np.array([-0.115, 0.112])  # from the pedal axle to the ankle, foot level

    def pose(spine, tuck):
        """The body with its hands on the brake hoods, or tucked on the aero bars. The legs are the same."""
        R, T, at = {}, {}, {}  # rotation, rest pivot and posed pivot for each part

        def put(p, rot, rest, posed):
            R[p], T[p], at[p] = rot, rest, posed

        lead = lambda p, q: at[p] + R[p] @ (q - T[p])
        ltop = joint("upperleg01.L")
        l1 = np.linalg.norm((joint("lowerleg01.L") - ltop)[:2])
        l2 = np.linalg.norm((joint("foot.L") - joint("lowerleg01.L"))[:2])
        hip_z = 0.098 if key == "m" else 0.102

        def ankle_at(a):
            pitch = np.radians(-14 - 9 * np.sin(a))
            c, s = np.cos(pitch), np.sin(pitch)
            pedal = BB + CRANK * np.array([np.cos(a), np.sin(a)])
            return pedal + np.array([c * ANKLE[0] - s * ANKLE[1], s * ANKLE[0] + c * ANKLE[1]]), pitch

        # Sit where the knee keeps a 28 degree bend at the bottom of the stroke.
        low, _ = ankle_at(np.radians(-105))
        reach = np.sqrt(l1 ** 2 + l2 ** 2 + 2 * l1 * l2 * np.cos(np.radians(30)))
        hx = SADDLE[0] + 0.05
        hip = np.array([hx, low[1] + np.sqrt(reach ** 2 - (hx - low[0]) ** 2)])
        hips_rest = (joint("upperleg01.L") + joint("upperleg01.R")) / 2
        put("pelvis", rot_z(spine["pelvis"]), hips_rest, np.array([hip[0], hip[1], 0]))
        prev = "pelvis"
        for p, j in (("lumbar", "spine05"), ("thorax", "spine03"), ("chest", "spine01"), ("neck", "neck01"), ("neck2", "neck03"), ("head", "head")):
            put(p, rot_z(spine[p]), joint(j), lead(prev, joint(j)))
            prev = p
        legs = {}
        for s, side in (("L", -1), ("R", 1)):
            put("clav" + s, R["chest"] @ np.eye(3), joint(f"clavicle.{s}"), lead("chest", joint(f"clavicle.{s}")))
            # Shoulders come forward to reach the bars.
            put("clav" + s, about(np.array([0, 1.0, 0]), side * 14) @ R["chest"], T["clav" + s], at["clav" + s])
            sh, el, wr = joint(f"upperarm01.{s}"), joint(f"lowerarm01.{s}"), joint(f"wrist.{s}")
            shoulder = lead("clav" + s, sh)
            if tuck:
                pad, grip = PAD * [1, 1, side], GRIP * [1, 1, side]
                elbow = shoulder + unit(pad - shoulder) * np.linalg.norm(el - sh)
                wrist = elbow + unit(grip - [0.075, 0, 0] - elbow) * np.linalg.norm(wr - el)
            else:
                wrist = HOOD * [1, 1, side] + np.array([-0.028, -0.036, side * 0.021])
                elbow = two_bone(shoulder, wrist, np.linalg.norm(el - sh), np.linalg.norm(wr - el), np.array([-0.35, -0.8, side * 0.55]))
            base_r = R["clav" + s]
            put("uarm" + s, align(base_r @ (el - sh), elbow - shoulder) @ base_r, sh, shoulder)
            fore = R["uarm" + s]
            put("farm" + s, align(fore @ (wr - el), wrist - elbow) @ fore, el, elbow)
            knuckle = joint(f"finger3-1.{s}")
            across = joint(f"finger5-1.{s}") - joint(f"finger2-1.{s}")
            rest_f = frame(knuckle - wr, across)
            want = (frame(np.array([0.97, -0.1, -side * 0.1]), np.array([-0.35, -0.94, side * 0.1])) if tuck
                    else frame(np.array([0.97, -0.2, side * 0.0]), np.array([-0.1, -0.62, side * 0.78])))
            put("hand" + s, want @ rest_f.T, wr, lead("farm" + s, wr))
            for f in range(1, 6):
                parent = "hand" + s
                axis = unit(want[:, 2])
                bend = 0
                # Fingers side by side, not spread, and the thumb along the hood.
                along = R["hand" + s] @ (joint(f"finger{f}-3.{s}") - joint(f"finger{f}-1.{s}"))
                close = about(want[:, 1], (0.5 if f == 1 else 0.85) * np.degrees(np.arctan2(along @ want[:, 2], along @ want[:, 0])))
                for seg, curl in enumerate((14, 18, 14) if f == 1 else CURL[f], 1):
                    j = joint(f"finger{f}-{seg}.{s}")
                    bend += curl
                    sign = -1 if s == "L" else 1
                    turn = about(axis, -sign * bend * (-1 if f == 1 else 1) * (0.4 if f == 1 else 1))
                    name = f"finger{f}-{seg}{s}"
                    put(name, turn @ close @ R["hand" + s], j, lead(parent, j))
                    parent = name
            # Legs: bound in the middle of the stroke, which keeps the bends small either way.
            ankle, pitch = ankle_at(np.radians(-20))
            h2 = np.array([hip[0], hip[1]])
            knee = two_bone(np.append(h2, 0), np.append(ankle, 0), l1, l2, np.array([1.0, 0.4, 0]))[:2]
            z = side * hip_z
            jh, jk, ja = joint(f"upperleg01.{s}"), joint(f"lowerleg01.{s}"), joint(f"foot.{s}")
            side_axis = np.array([0, 0, 1.0])
            a, b, c = (np.array([*q, z]) for q in (h2, knee, ankle))
            put("thigh" + s, frame(b - a, side_axis) @ frame(jk - jh, side_axis).T, jh, a)
            put("shin" + s, frame(c - b, side_axis) @ frame(ja - jk, side_axis).T, jk, b)
            toe = joint(f"toe3-1.{s}")
            flat = np.array([toe[0] - ja[0], 0, toe[2] - ja[2]])
            put("foot" + s, frame(np.array([np.cos(pitch), np.sin(pitch), side * 0.05]), side_axis) @ frame(flat, side_axis).T, ja, c)
            legs[s] = {"hip": a.tolist(), "knee": b.tolist(), "ankle": c.tolist(), "pitch": float(pitch)}

        posed = np.zeros_like(shaped)
        for p, i in pid.items():
            w = W[:, i:i + 1]
            posed += w * ((shaped - T[p]) @ R[p].T + at[p])
        if "--debug" in sys.argv:
            print(key, "tuck" if tuck else "hoods", "hip", hip, "saddle gap", hip[1] - SADDLE[1], "shoulder", at["uarmR"], "elbow", at["farmR"], "wrist", at["handR"], "head", at["head"], "l1 l2", l1, l2)
        # Flatten what rests on the saddle.
        seat = np.isin(main, ["pelvis", "thighL", "thighR"]) & (posed[:, 0] < SADDLE[0] + 0.16) & (np.abs(posed[:, 2]) < 0.075)
        posed[seat, 1] = np.maximum(posed[seat, 1], SADDLE[1] - 0.004)
        eyes = (lead("head", joint("eye.L")) + lead("head", joint("eye.R"))) / 2
        return posed, at, legs, l1, l2, eyes, R

    posed, at, legs, l1, l2, eyes, turn = pose(SPINE, False)
    tucked, tucked_at, *_, tucked_turn = pose(TUCK, True)

    # ---- textures ----
    skin = Image.open(SRC / "textures" / f"{spec['skin']}.jpg").convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)
    skin = np.asarray(skin).astype(np.float32)
    uvs = base["uvs"].reshape(-1, 2)
    total = lambda *names: W[:, [i for p, i in pid.items() if p.rstrip("LR") in names or (names[0] == "hand" and p.startswith("finger"))]].sum(1)
    fields = np.stack([P[:, 0], P[:, 1], P[:, 2], total("uarm"), total("farm"), total("hand"), total("thigh"), total("shin"), total("foot"),
                       total("head", "neck", "neck2"), finger], 1)
    grid = np.full((SIZE, SIZE, fields.shape[1]), np.nan, np.float32)
    tris = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    tuv = np.concatenate([quv[:, [0, 1, 2]], quv[:, [0, 2, 3]]])
    for t, u in zip(tris, tuv):
        q = uvs[u] * SIZE
        q[:, 1] = SIZE - q[:, 1]
        x0, y0 = np.floor(q.min(0) - 1.5).astype(int)
        x1, y1 = np.ceil(q.max(0) + 1.5).astype(int)
        gx, gy = np.meshgrid(np.arange(max(0, x0), min(SIZE, x1)), np.arange(max(0, y0), min(SIZE, y1)))
        d = (q[1, 1] - q[2, 1]) * (q[0, 0] - q[2, 0]) + (q[2, 0] - q[1, 0]) * (q[0, 1] - q[2, 1])
        if abs(d) < 1e-9 or not gx.size:
            continue
        a = ((q[1, 1] - q[2, 1]) * (gx + .5 - q[2, 0]) + (q[2, 0] - q[1, 0]) * (gy + .5 - q[2, 1])) / d
        b = ((q[2, 1] - q[0, 1]) * (gx + .5 - q[2, 0]) + (q[0, 0] - q[2, 0]) * (gy + .5 - q[2, 1])) / d
        c = 1 - a - b
        pad = 0.12
        inside = (a > -pad) & (b > -pad) & (c > -pad)
        exact = (a >= 0) & (b >= 0) & (c >= 0)
        yy, xx = gy[inside], gx[inside]
        value = a[inside, None] * fields[t[0]] + b[inside, None] * fields[t[1]] + c[inside, None] * fields[t[2]]
        free = np.isnan(grid[yy, xx, 0]) | exact[inside]
        grid[yy[free], xx[free]] = value[free]
    empty = np.isnan(grid[..., 0])
    grid = np.nan_to_num(grid, nan=-5)
    x, y, z, w_uarm, w_farm, w_hand, w_thigh, w_shin, w_foot, hd, fi = np.moveaxis(grid, 2, 0)

    def limb_at(a, b):
        """Share of the way from joint a to joint b, taking the limb on the texel's own side."""
        a, b = joint(f"{a}.R"), joint(f"{b}.R")
        d = b - a
        return ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (np.abs(z) - a[2]) * d[2]) / (d @ d)

    neck_side = joint("upperarm01.R")[2] * 0.55
    arm = w_uarm + w_farm + w_hand
    limb_leg = w_thigh + w_shin + w_foot
    sl = np.where(w_farm + w_hand > 0.5, 1 + np.clip(limb_at("lowerarm01", "wrist"), 0, 1.4), limb_at("upperarm01", "lowerarm01"))
    sl = np.where((arm > 0.02) & (np.abs(z) > neck_side), sl, -1)
    lg = np.where(w_shin + w_foot > 0.5, 1 + np.clip(limb_at("lowerleg01", "foot"), 0, 1.2), limb_at("upperleg01", "lowerleg01"))
    lg = np.where((limb_leg > 0.02) & (arm < 0.02), lg, -1)
    lg = np.where(w_foot > 0.5, 2.6, lg)
    co = np.where((arm < 0.5) & (y > neck_base[1] - 0.15), y - neck_base[1] - 0.012 + 0.35 * (x - neck_base[0]), -1)
    co = np.where(hd > 0.97, 0.2, co)
    wa = np.where(arm > 0.02, 1, y - (hip_y + 0.075))
    soft = 0.001
    top = step(-soft, soft, wa) * step(soft, -soft, co) * step(0.83, 0.82, sl)
    top *= wa > -soft
    shorts = step(soft, -soft, wa) * step(0.745, 0.735, lg)
    sock = step(1.625, 1.635, lg) * (lg < 2.3)
    shoe = (lg > 2.28).astype(np.float32)
    glove = step(2.02, 2.05, sl) * step(1.32, 1.29, fi)
    sleeve_top = np.clip(sl, 0, 1)
    chest_y = (y - hip_y) / (neck_base[1] - hip_y)
    swoop = chest_y + 0.35 * np.abs(z) * 2 + 0.06 * np.sin(x * 9)
    accent = np.maximum.reduce([
        step(0.70, 0.705, sl) * step(0.84, 0.83, sl),                       # cuffs
        step(0.60, 0.605, swoop) * step(0.735, 0.73, swoop) * (sl < 0.02),  # chest band
        step(-0.022, -0.020, co) * (sl < 0.4),                              # collar
        step(0.13, 0.132, np.abs(z)) * step(0.55, 0.54, chest_y) * (sl < 0.02),  # side panels
    ]) * top
    lum = lambda c: np.array(c, np.float32)
    rgb = skin.copy()
    # Hair under the helmet.
    hx_ = x - skull[0]
    hy_ = y - skull[1]
    hair = hd * step(-0.012, -0.03, hx_ - 0.35 * np.maximum(0, hy_ - 0.05)) * step(-0.045, -0.02, hy_) + hd * step(0.135, 0.15, hy_)
    hair = np.clip(hair, 0, 1) * (sl < 0)
    strands = 0.6 + 0.8 * noise3(np.stack([x * 700, y * 60, z * 700], -1), 5)
    rgb = rgb * (1 - hair[..., None]) + lum(spec["hair"]) * strands[..., None] * hair[..., None]
    weave = 0.93 + 0.14 * noise3(np.stack([x, y, z], -1) * 900, 2)
    def cover(mask, color):
        nonlocal rgb
        rgb = rgb * (1 - mask[..., None]) + lum(color) * weave[..., None] * mask[..., None]
    cover(shorts, (24, 26, 30))
    band = shorts * step(0.665, 0.67, lg)
    cover(band, (40, 43, 48))
    cover(sock, (232, 233, 230))
    cover(sock * step(1.66, 1.655, lg), (30, 32, 36))
    cover(glove, (26, 28, 31))
    foot_y = y - P[:, 1].min()
    cover(shoe, (236, 237, 238))
    cover(shoe * step(0.017, 0.014, foot_y), (28, 29, 31))
    ankle_x = joint("foot.L")[0]
    for i in (0.07, 0.105, 0.14):
        cover(shoe * step(0.006, 0.004, np.abs(x - ankle_x - i)) * step(0.035, 0.04, foot_y), (60, 62, 66))
    fabric = np.clip(top, 0, 1)
    white = lum((238, 238, 238))
    rgb = rgb * (1 - fabric[..., None]) + white * weave[..., None] * fabric[..., None]
    zipper = top * step(0.0035, 0.0025, np.abs(z)) * (x > neck_base[0] - 0.02) * (sl < 0)
    cover(zipper, (70, 72, 75))
    accent *= 1 - zipper
    bare = np.clip(1 - np.maximum.reduce([top, shorts, sock, shoe, glove, hair]), 0, 1)
    mask = np.stack([np.clip(top - accent - zipper, 0, 1), accent, bare], -1)

    # Bumps: weave, folds at the waist and shoulders, seams.
    p3 = np.stack([x, y, z], -1)
    folds = noise3(p3 * [16, 55, 16] + 3 * noise3(p3 * 9, 7)[..., None], 8) * 0.6 + noise3(p3 * [40, 95, 40], 9) * 0.4
    fold_at = np.maximum(step(0.42, 0.05, chest_y), step(0.14, 0.02, np.abs(sleeve_top - 0.12)) * (sl > -0.5) * 0.8) * 0.8 + 0.2
    bump = 0.5 + top * (folds - 0.5) * fold_at * 0.95 + shorts * (folds - 0.5) * 0.18
    seams = np.maximum.reduce([
        top * step(0.0035, 0.001, np.abs(np.abs(z) - 0.13)) * (sl < 0),
        top * step(0.006, 0.001, np.abs(sl - 0.70)),
        shorts * step(0.006, 0.001, np.abs(lg - 0.67)),
        top * step(0.0025, 0.0008, np.abs(np.abs(z) - 0.045)) * (x < lower_back[0]) * step(0.27, 0.25, y - hip_y),
        top * step(0.003, 0.001, np.abs(y - hip_y - 0.255)) * (x < lower_back[0]) * (np.abs(z) < 0.13),
    ])
    bump = bump - 0.12 * seams + (weave - 1) * 0.12 * (top + shorts + sock)
    # Jersey hems stand proud of the skin.
    bump += 0.1 * np.clip(top + shorts + sock + glove, 0, 1)

    def save(a, name, size, quality):
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
        im.resize((size, size), Image.LANCZOS).save(OUT / name, quality=quality, method=6)

    rgb[empty] = (128, 110, 100)
    save(rgb, f"rider-{key}-color.webp", 2048, 86)
    save(mask * 255, f"rider-{key}-mask.webp", 2048, 88)
    save(bump * 255, f"rider-{key}-bump.webp", 2048, 84)

    # ---- mesh, split where the texture has seams ----
    pairs = np.stack([quads.ravel(), quv.ravel()], 1)
    uniq, inverse = np.unique(pairs, axis=0, return_inverse=True)
    q = inverse.reshape(-1, 4)
    index = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    nrm = normals(posed)
    bone = {p: i for i, p in enumerate(BONES)}
    group = np.zeros((body, len(BONES)))
    for p, i in pid.items():
        group[:, bone["hand" + p[-1] if p.startswith("finger") else p]] += W[:, i]  # a closed hand moves as one
    order = np.argsort(-group, 1)[:, :4]
    top4 = np.take_along_axis(group, order, 1)
    top4 /= top4.sum(1, keepdims=True)
    order = np.where(top4 > 0.002, order, 0)
    share = np.round(top4 * 255)
    share[:, 0] += 255 - share.sum(1)  # anything but a full sum would pull the skin towards the ground
    joints = {p: {"parent": up, "at": at[p].tolist(), "tuckAt": tucked_at[p].tolist(), "tuckTurn": quat(tucked_turn[p] @ turn[p].T)}
              for p, up in PARENTS.items()}
    if "--debug" in sys.argv:
        moved = np.zeros_like(posed)
        for p, i in bone.items():
            j = joints.get(p)
            w = (top4 * (order == i)).sum(1)[:, None]
            moved += w * ((posed - at[p]) @ (tucked_turn[p] @ turn[p].T).T + tucked_at[p] if j else posed)
        off = np.linalg.norm(moved - tucked, axis=1)
        print(key, "tuck by bones is off by", np.round(np.percentile(off, [50, 90, 99, 100]) * 1000, 1), "mm")
    v = uniq[:, 0]
    write_pack(OUT / f"rider-{key}.pack", {
        "legs": legs, "l1": float(l1), "l2": float(l2), "ankle": ANKLE.tolist(),
        "joints": joints, "headTilt": SPINE["head"],
        "skull": head_box(posed, main, at["head"], SPINE["head"]),
        "eyes": eyes.tolist(),
        "bike": {"bb": BB.tolist(), "crank": CRANK, "hood": HOOD.tolist(), "saddle": SADDLE.tolist(), "pedalZ": PEDAL_Z},
    }, {
        "position": posed[v].astype("<f4"), "normal": np.round(nrm[v] * 32767).astype("<i2"),
        "uv": uvs[uniq[:, 1]].astype("<f4"), "skin": order[v].astype("u1"),
        "weight": share[v].astype("u1"), "index": index.astype("<u2"),
    })
    print(key, len(v), "vertices", len(index), "triangles")


def head_box(posed, main, pivot, tilt):
    """Extents of the head in its own upright axes, for fitting the helmet and glasses."""
    q = (posed[main == "head"] - pivot) @ rot_z(tilt)
    return {"min": q.min(0).tolist(), "max": q.max(0).tolist()}


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    meta, base = read_pack(SRC / "base.pack")
    tmeta, tdata = read_pack(SRC / "targets.pack")
    for key, spec in BODIES.items():
        build(key, spec, meta, base, tmeta, tdata)
