"""Make the ride's surface pictures: leaves, bark, ground, asphalt and clouds.

Usage: python build_textures.py <@dgreenheck/ez-tree package> <aframe-enviropacks package> [names]
"""
import pathlib
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

EZ, ENV = map(pathlib.Path, sys.argv[1:3])
ONLY = sys.argv[3:]
SKY = [n for n in ONLY if n.startswith("clouds-")]  # a single sky, by the name of its file
OUT = pathlib.Path(__file__).resolve().parents[2] / "src/renderer/public/world"
# Each sky: where its light comes from (as in sky.ts), how much more or less cloud than usual, width in pixels, and high wisps.
SKIES = {
    "clouds": ((-0.62, 0.62, 0.48), 0.0, 4096, 0.5),
    "clouds-low": ((-0.93, 0.3, 0.2), 0.05, 4096, 0.75),
    "clouds-grey": ((-0.4, 0.85, 0.32), 0.95, 2048, 0.0),
}
rng = np.random.default_rng(8)


def picture(path, size, mode="RGB"):
    return np.asarray(Image.open(path).convert(mode).resize((size, size), Image.LANCZOS)).astype(np.float32) / 255


def save(name, a, quality=84, **extra):
    im = Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8))
    im.save(OUT / f"{name}.webp", quality=quality, method=6, **extra)
    print(name, im.size, (OUT / f"{name}.webp").stat().st_size // 1024, "KB")


def soft(size, sigma):
    """Tileable noise with mean 0 and deviation 1."""
    n = ndimage.gaussian_filter(rng.standard_normal((size, size)), sigma, mode="wrap")
    return (n - n.mean()) / n.std()


def normal_map(height, strength):
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = np.stack([-dx, dy, np.ones_like(dx)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True) * 0.5 + 0.5


def grey(a):
    return a @ np.array([0.3, 0.59, 0.11], np.float32)


def leaves():
    cell = 1024
    atlas = np.zeros((2 * cell, 2 * cell, 4), np.float32)
    for i, name in enumerate(["ash", "aspen", "oak", "pine"]):
        a = picture(EZ / f"src/lib/assets/leaves/{name}_color.png", cell, "RGBA")
        rgb, alpha = a[..., :3], a[..., 3]
        if name == "aspen":  # autumn gold to summer green
            g = grey(rgb)[..., None]
            rgb = np.clip(g ** 1.1 * np.array([0.62, 0.92, 0.30]), 0, 1)
        if name == "pine":
            g = grey(rgb)[..., None]
            rgb = np.clip((rgb * 0.45 + g * np.array([0.5, 0.72, 0.44]) * 0.55) * 0.95, 0, 1)
        # Bleed the leaf colour outwards so distant mipmaps do not pick up a dark fringe.
        solid = alpha > 0.6
        near = ndimage.distance_transform_edt(~solid, return_distances=False, return_indices=True)
        rgb = np.where(solid[..., None], rgb, rgb[near[0], near[1]])
        y, x = divmod(i, 2)
        atlas[y * cell:(y + 1) * cell, x * cell:(x + 1) * cell] = np.dstack([rgb, alpha])
    save("leaves", atlas, 82, exact=True)


def bark():
    for name in ["oak", "pine", "birch"]:
        save(f"bark-{name}", picture(EZ / f"src/lib/assets/bark/{name}_color_1k.jpg", 1024), 78)
        save(f"bark-{name}-normal", picture(EZ / f"src/lib/assets/bark/{name}_normal_1k.jpg", 512), 80)


def ground():
    size = 1024
    turf = picture(EZ / "src/app/public/grass.jpg", size)
    # Real turf is never one green: straw, clover and shade in patches.
    patch = np.clip(soft(size, 26) * 0.5 + 0.5, 0, 1)[..., None]
    straw = np.clip(soft(size, 3) * 0.35 + 0.25, 0, 1)[..., None]
    g = grey(turf)[..., None]
    turf = turf * 1.55
    turf = turf * (0.82 + 0.36 * patch) * (1 - 0.35 * straw) + g * np.array([2.1, 1.85, 0.95]) * 0.35 * straw
    save("grass", turf, 80)
    save("grass-normal", normal_map(ndimage.gaussian_filter(g[..., 0], 0.8, mode="wrap"), 9), 82)

    floor = picture(EZ / "src/app/public/dirt_color.jpg", size) * 0.8
    canvas = Image.fromarray(np.clip(floor * 255, 0, 255).astype(np.uint8)).convert("RGBA")
    height = Image.new("L", (size, size), 0)
    litter = []
    for name in ["ash", "oak", "aspen"]:
        a = Image.open(EZ / f"src/lib/assets/leaves/{name}_color.png").convert("RGBA")
        litter.append(a.crop(a.getbbox()))
    for i in range(1500):
        a = litter[i % 3]
        s = rng.integers(46, 100)
        a = a.resize((s, int(s * a.height / a.width)), Image.LANCZOS)
        shade = np.asarray(a).astype(np.float32)
        tint = np.array([[118, 84, 50], [146, 104, 60], [92, 70, 46], [70, 84, 42]][rng.integers(4)]) / 128
        lum = shade[..., :3].mean(-1, keepdims=True) / 110
        shade[..., :3] = np.clip(lum * tint * 78 * (0.45 + 0.75 * i / 1500), 0, 255)
        a = Image.fromarray(shade.astype(np.uint8)).rotate(rng.uniform(0, 360), expand=True, resample=Image.BICUBIC)
        x, y = rng.integers(0, size, 2)
        for ox in (0, -size):
            for oy in (0, -size):
                canvas.paste(a, (x + ox, y + oy), a)
                height.paste(int(60 + 180 * i / 1500), (x + ox, y + oy), a.getchannel("A"))
    floor = np.asarray(canvas.convert("RGB")).astype(np.float32) / 255
    # Moss and seedlings.
    moss = np.clip(soft(size, 18) * 0.9 - 0.5, 0, 1)[..., None]
    floor = floor * (1 - moss * 0.75) + turf * 0.8 * moss * 0.75
    save("litter", floor, 80)
    h = np.asarray(height).astype(np.float32) / 255 + grey(floor) * 0.6
    save("litter-normal", normal_map(ndimage.gaussian_filter(h, 0.9, mode="wrap"), 4), 82)

    rock = picture(ENV / "asset/mossy_rock_2k_jpg/mossy_rock_diff_2k.jpg", size)
    save("rock", rock * 0.9, 78)
    save("rock-normal", picture(ENV / "asset/mossy_rock_2k_jpg/mossy_rock_nor_2k.jpg", size), 82)


def stones(size, scale, seed_count):
    """Packed rounded stones: height, and a random value per stone."""
    pts = rng.random((seed_count, 2)) * size
    grid = np.zeros((size * 3, size * 3), bool)
    label = np.zeros((size * 3, size * 3), np.int32)
    for ox in range(3):
        for oy in range(3):
            q = (pts + [ox * size, oy * size]).astype(int)
            grid[q[:, 1], q[:, 0]] = True
            label[q[:, 1], q[:, 0]] = np.arange(seed_count)
    lo, hi = size - 64, 2 * size + 64
    d, idx = ndimage.distance_transform_edt(~grid[lo:hi, lo:hi], return_indices=True)
    who = label[lo:hi, lo:hi][idx[0], idx[1]][64:-64, 64:-64]
    d = d[64:-64, 64:-64]
    return np.clip(1 - (d / scale) ** 2, 0, 1), rng.random(seed_count)[who], who


def road():
    size = 1024  # 2.6 m square
    small, value, _ = stones(size, 3.2, 52000)
    chips, cvalue, _ = stones(size, 4.0, 17000)
    shown = cvalue > 0.45
    h = small * 0.45 + chips * shown * 0.8 + soft(size, 1) * 0.06
    tone = 0.2 + 0.05 * value * small + shown * chips * (0.015 + 0.1 * (cvalue - 0.45)) + soft(size, 40) * 0.008 + soft(size, 0.7) * 0.012
    tint = np.stack([tone * (1.02 + 0.06 * (value - 0.5)), tone * 1.0, tone * (0.97 - 0.05 * (value - 0.5))], -1)
    save("asphalt", tint * 1.75, 84)
    save("asphalt-normal", normal_map(ndimage.gaussian_filter(h, 0.7, mode="wrap"), 1.7), 84)

    big, value, _ = stones(size, 13, 3600)
    fine, fvalue, _ = stones(size, 5, 16000)
    show = value > 0.35
    h = np.maximum(big * show, fine * 0.45)
    tone = 0.20 + fine * 0.12 * (0.5 + fvalue) + show * big * (0.16 + 0.26 * value)
    warm = np.stack([tone * 1.06, tone * 1.0, tone * 0.9], -1)
    save("gravel", warm * 1.15, 82)
    save("gravel-normal", normal_map(ndimage.gaussian_filter(h, 0.8, mode="wrap"), 3), 82)

    # Wear across the full 7.8 m of road and 31.2 m along it: R sealed cracks, G open cracks, B stains and patches.
    w, l = 1024, 4096
    crack = Image.new("L", (w, l * 3), 0)
    seal = Image.new("L", (w, l * 3), 0)
    dc, ds = ImageDraw.Draw(crack), ImageDraw.Draw(seal)

    def walk(draw, x, y, angle, length, wobble, width, branch=0.0):
        heading = angle
        for _ in range(int(length / 9)):
            # Cracks jitter from step to step but hold their course.
            heading += rng.normal(0, wobble * 0.25)
            angle = heading + rng.normal(0, wobble * 3.2)
            nx, ny = x + np.cos(angle) * 9, y + np.sin(angle) * 9
            for o in (0, l, 2 * l):
                draw.line([x, y % l + o, nx, y % l + (ny - y) + o], fill=int(rng.integers(150, 256)), width=width)
            x, y = nx, ny
            if branch and rng.random() < branch:
                walk(draw, x, y, angle + rng.choice([-1, 1]) * rng.uniform(0.6, 1.3), length * 0.25, wobble * 1.4, max(1, width - 1))

    for i in range(7):
        y = (i + rng.uniform(0.2, 0.8)) * l / 7
        sealed = rng.random() < 0.6
        walk(ds if sealed else dc, rng.uniform(0, 120) if rng.random() < .7 else 500, y, rng.normal(0, 0.05), rng.uniform(600, 1100), 0.13, 9 if sealed else 3, 0.03)
    for x, sealed in ((505, True), (252, False), (770, False)):
        walk(ds if sealed else dc, x, 0, np.pi / 2, l * (1 if sealed else 0.55), 0.045, 8 if sealed else 3, 0.02)
    for _ in range(5):
        x, y = rng.uniform(60, 960), rng.uniform(0, l)
        for _ in range(9):
            walk(dc, x + rng.normal(0, 40), y + rng.normal(0, 90), rng.uniform(0, 6.3), 170, 0.3, 2, 0.08)
    mid = slice(l, 2 * l)
    lane = np.abs((np.arange(w) / w * 2) % 1 - 0.5)[None, :]  # 0 in the middle of a lane
    stain = ndimage.gaussian_filter1d(ndimage.gaussian_filter(rng.standard_normal((l, w)), (90, 14), mode="wrap"), 30, axis=0, mode="wrap")
    stain = stain / stain.std() * 0.12 + 0.5 - 0.13 * np.exp(-((lane - 0.0) / 0.09) ** 2) + 0.09 * np.exp(-((lane - 0.24) / 0.09) ** 2)
    for _ in range(3):
        x0, y0 = rng.integers(30, 560), rng.integers(100, l - 900)
        stain[y0:y0 + rng.integers(300, 800), x0:x0 + rng.integers(240, 430)] -= 0.17
    a = np.stack([
        ndimage.gaussian_filter(np.asarray(seal)[mid].astype(np.float32) / 255, 1.2),
        ndimage.gaussian_filter(np.asarray(crack)[mid].astype(np.float32) / 255, 0.6),
        np.clip(stain, 0, 1),
    ], -1)
    save("roadwear", a, 82)


def noise():
    size = 512
    layers = [sum(soft(size, s) * k for s, k in pairs) for pairs in (((60, 1), (22, .6), (8, .35), (3, .2)), ((28, 1), (10, .5), (4, .3)), ((7, 1), (2.5, .5)))]
    save("noise", np.stack([np.clip(n / n.std() * 0.18 + 0.5, 0, 1) for n in layers], -1), 90)
    # Two trains of ripples for the lakes.
    y, x = np.mgrid[0:size, 0:size] / size * 2 * np.pi
    h = np.zeros((size, size))
    for _ in range(70):
        kx, ky = rng.integers(-26, 27, 2)
        k = np.hypot(kx, ky)
        if k > 3:
            h += np.sin(kx * x + ky * y + rng.uniform(0, 6.3)) / k ** 1.3 * (0.4 + max(0, kx / k))
    save("ripples", normal_map(h, 1.7), 90)


def step01(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def clouds():
    for name, sky in SKIES.items():
        if not SKY or name in SKY:
            clouds_of(name, *sky)


def clouds_of(name, sun_at, more, W, wisps):
    """Cumulus, marched once from the ground: R sunlight, G skylight, B cover."""
    rng = np.random.default_rng(8)
    SUN = np.array(sun_at) / np.linalg.norm(sun_at)
    n = 128
    def volume(octaves):
        v = np.zeros((n, n, n), np.float32)
        for sigma, k in octaves:
            a = ndimage.gaussian_filter(rng.standard_normal((n, n, n)).astype(np.float32), sigma, mode="wrap")
            v += a / a.std() * k
        return v / v.std()
    base, detail = volume([(9, 1), (4.5, .5), (2.2, .25)]), volume([(3.2, 1), (1.6, .6), (0.8, .35)])

    def look(v, p):
        q = p - np.floor(p)
        q = q * n
        i = q.astype(np.int32)
        f = q - i
        i %= n
        j = (i + 1) % n
        out = 0
        for a in (0, 1):
            for b in (0, 1):
                for c in (0, 1):
                    w = (f[:, 0] if a else 1 - f[:, 0]) * (f[:, 1] if b else 1 - f[:, 1]) * (f[:, 2] if c else 1 - f[:, 2])
                    out = out + w * v[(j if a else i)[:, 0], (j if b else i)[:, 1], (j if c else i)[:, 2]]
        return out

    LOW, HIGH = 1300.0, 3100.0
    def density(p, fine=True):
        h = (p[:, 1] - LOW) / (HIGH - LOW)
        cover = look(base, p / np.float32(15000) * [1, 0.0, 1] + [0, 0.31, 0])
        shape = look(base, p / np.float32(5200) + 0.4)
        flat = np.clip(h / 0.07, 0, 1)
        puff = cover * 0.75 + shape * 0.62 - 0.62 + more - h * 1.9
        d = puff
        if fine:
            d = d + look(detail, p / np.float32(2100)) * 0.17 + look(detail, p / np.float32(690) + 0.7) * 0.07
        return np.clip(d * 2.6 - 0.06, 0, 1) * flat * (h > 0) * (h < 1)

    H = W * 7 // 32
    u, v = np.meshgrid((np.arange(W) + .5) / W, (np.arange(H) + .5) / H)
    el = (1 - v) ** 2 * np.pi / 2
    az = (u - 0.5) * 2 * np.pi
    dirs = np.stack([np.cos(el) * np.cos(az), np.sin(el), np.cos(el) * np.sin(az)], -1).reshape(-1, 3).astype(np.float32)
    out = np.zeros((W * H, 3), np.float32)
    STEPS = 72
    chunk = 262144
    for s in range(0, len(dirs), chunk):
        d = dirs[s:s + chunk]
        lift = np.maximum(d[:, 1], 0.012)
        t0, t1 = LOW / lift, np.minimum(HIGH / lift, 60000)
        step = np.maximum(t1 - t0, 0) / STEPS
        clear = np.ones(len(d), np.float32)
        sun = np.zeros(len(d), np.float32)
        sky = np.zeros(len(d), np.float32)
        mu = d @ SUN
        phase = 0.55 + 0.9 * np.clip(mu, 0, 1) ** 6 + 0.35 * np.clip(mu, 0, 1) ** 60
        jitter = rng.random(len(d)).astype(np.float32) * 0.6
        for k in range(STEPS):
            live = np.flatnonzero((clear > 0.02) & (step > 0))
            if not live.size:
                break
            p = d[live] * (t0[live] + (k + jitter[live]) * step[live])[:, None]
            rho = density(p)
            hit = rho > 0.004
            if not hit.any():
                continue
            live, p, rho = live[hit], p[hit], rho[hit]
            depth = 0
            for m, w in ((90, 110), (240, 190), (560, 380)):
                depth = depth + density(p + SUN.astype(np.float32) * m, False) * w
            take = 1 - np.exp(-rho * np.minimum(step[live], 260) * 0.012)
            lit = np.exp(-depth * 0.0075) * 0.75 + np.exp(-depth * 0.0016) * 0.25
            powder = 1 - 0.55 * np.exp(-rho * 5)
            h = np.clip((p[:, 1] - LOW) / (HIGH - LOW) * 1.9, 0, 1)
            sun[live] += clear[live] * take * lit * powder * phase[live]
            sky[live] += clear[live] * take * (0.42 + 0.58 * h)
            clear[live] *= 1 - take
        out[s:s + chunk] = np.stack([sun, sky, 1 - clear], -1)
        print(name, s // chunk + 1, "of", -(-len(dirs) // chunk), flush=True)
    a = out.reshape(H, W, 3)
    # Fade out stray specks, colour and cover alike.
    cover = ndimage.gaussian_filter(a[..., 2], 12, mode=("nearest", "wrap"))
    a *= step01((cover - 0.12) / 0.25)[..., None]
    if wisps:
        # Ice clouds far above, combed out by the wind and seen through the gaps.
        lift = np.maximum(dirs[:, 1], 0.03)
        x, z = dirs[:, 0] / lift * 9, dirs[:, 2] / lift * 9
        def layer(kx, kz, at):
            return look(base, np.stack([x * kx, np.full_like(x, at), z * kz], -1).astype(np.float32))
        bend = layer(0.02, 0.02, 0.2) * 1.1
        x = x + bend
        comb = layer(0.05, 0.018, 0.5) * 0.5 + layer(0.16, 0.05, 0.8) * 0.4 + layer(0.45, 0.14, 0.1) * 0.3 + layer(1.1, 0.4, 0.4) * 0.16
        where = step01((layer(0.007, 0.007, 0.65) + 0.35) / 1.3)
        thin = (step01((comb + 0.6) / 2.8) * where * step01((dirs[:, 1] - 0.05) / 0.25) * wisps).reshape(H, W)
        gap = (1 - a[..., 2]) * thin
        a = a + np.stack([gap * 0.62, gap * 0.75, gap], -1)
    a = np.stack([ndimage.gaussian_filter(a[..., i], (1.6, 1.6), mode=("nearest", "wrap")) for i in range(3)], -1)
    # Store colour undimmed by cover, so thin edges stay bright.
    # Where there is next to none, the colour of thin ice stands in, or its edges would turn dark.
    a[..., :2] = (a[..., :2] + np.float32([0.62, 0.75]) * 0.02) / (a[..., 2:3] + 0.02)
    a[..., 0] /= 1.6
    save(name, a, 88)


def rough():
    """How matt each surface is, read from its picture: polished stone and waxy leaves shine, dust and moss do not."""
    def detail(name):
        g = grey(picture(OUT / f"{name}.webp", 1024))
        fine = g - ndimage.gaussian_filter(g, 14, mode="wrap")
        return np.clip(fine / fine.std() * 0.5, -1, 1), ndimage.gaussian_filter(g, 40, mode="wrap")
    turf, _ = detail("grass")
    leaf, _ = detail("litter")
    rock, tone = detail("rock")
    moss = np.clip(soft(1024, 30) * 0.5 + 0.5, 0, 1)
    save("rough", np.stack([0.82 - turf * 0.14, 0.78 - leaf * 0.2, 0.72 - rock * 0.16 + (moss - 0.5) * 0.2 - (tone - tone.mean()) * 0.6], -1), 82)
    tar, _ = detail("asphalt")
    grit, _ = detail("gravel")
    save("rough-road", np.stack([0.84 - tar * 0.17, 0.86 - grit * 0.14, 0.5 + soft(1024, 9) * 0.14], -1), 82)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for job in (leaves, bark, ground, road, noise, clouds, rough):
        if not ONLY or job.__name__ in ONLY or (job is clouds and SKY):
            job()
