import { middle, paint, type Point } from '../solid';
import { masts } from './masts';
import { BLACK, GLASS, MASONRY, SLATE, TIMBER, WHITE } from './paints';
import { Site, v } from './site';

/** The sandstone museum on top of Mount Diablo, with its beacon. */
export function diablo(site: Site, museum: number[]): void {
  const outline = site.local(museum);
  if (!site.near(outline[0])) return;
  const sand = paint(0.42, 0.34, 0.24);
  site.glimpse(middle(outline), 260);
  site.place(outline[0], 9000, ({ solid, walls, local }) => {
    const top = site.building(walls, local, outline, 5, sand, paint(0.34, 0.29, 0.22), MASONRY, 0);
    const [x, y] = local(site.at(-121.914147, 37.881692));
    solid.turned(x, y, top - 7, [[4.3, 0], [4.1, 11.5], [4.5, 11.7], [4.5, 12.8], [0, 12.8]], sand, 8);
    solid.turned(x, y, top + 5.5, [[1.2, 0], [1.2, 2.4], [0, 3.2]], GLASS, 10);
  });
}

/** Golden: the white M of the School of Mines on Mount Zion, the television masts and Buffalo Bill's museum. */
export function golden(site: Site, museum: number[]): void {
  const peak = site.at(-105.24189, 39.74368);
  if (!site.near(peak)) return;
  // The maps don't give its place on the mountain, so it lies on the steepest part of the side facing the town.
  const town = site.at(-105.2211, 39.7555);
  const far = Math.hypot(town[0] - peak[0], town[1] - peak[1]);
  const u: Point = [(town[0] - peak[0]) / far, (town[1] - peak[1]) / far];
  const fall = (t: number) => site.height([peak[0] + u[0] * (t - 25), peak[1] + u[1] * (t - 25)])
    - site.height([peak[0] + u[0] * (t + 25), peak[1] + u[1] * (t + 25)]);
  let out = 60;
  for (let t = 60; t < 700; t += 10) if (fall(t) > fall(out)) out = t;
  const c: Point = [peak[0] + u[0] * out, peak[1] + u[1] * out];
  site.place(c, 7000, ({ solid }) => {
    const stones = paint(0.86, 0.86, 0.83);
    // The letter lies on the slope, 32 metres each way: four strokes of small slabs.
    const strokes: [number, number, number, number][] = [[-14, -16, -14, 16], [-14, 16, 0, -4], [0, -4, 14, 16], [14, -16, 14, 16]];
    const on = (s: number, t: number) => {
      const p: Point = [-u[1] * -s - u[0] * t, u[0] * -s - u[1] * t]; // reads the right way up from the town
      return v(p[0], site.height([c[0] + p[0], c[1] + p[1]]) + 1.1, p[1]);
    };
    for (const [s0, t0, s1, t1] of strokes) {
      for (let k = 0; k < 14; k++) {
        const at = (f: number, w: number) => on(s0 + (s1 - s0) * f + w, t0 + (t1 - t0) * f);
        solid.quad(at(k / 14, -2.4), at(k / 14, 2.4), at((k + 1) / 14, 2.4), at((k + 1) / 14, -2.4), stones);
      }
    }
  });
  site.ground.clear(c, 30);
  site.glimpse(c, 1500, 6);
  masts(site, [[-105.2442089, 39.7203202, 90], [-105.2378137, 39.7291572, 75], [-105.2360875, 39.7289151, 60],
    [-105.2349339, 39.7300867, 110], [-105.2358743, 39.7326294, 70], [-105.2372603, 39.7331264, 55]]);
  const outline = site.local(museum);
  site.place(outline[0], 4000, ({ walls, local }) => { site.building(walls, local, outline, 5, TIMBER, SLATE, 0.4, 2.5); });
}

/** Mokuaikaua Church in Kailua: black lava walls and a white steeple. */
export function kona(site: Site, church: number[]): void {
  const outline = site.local(church);
  if (!site.near(outline[0])) return;
  site.place(outline[0], 5000, ({ solid, walls, local }) => {
    const lava = paint(0.13, 0.12, 0.115);
    const top = site.building(walls, local, outline, 7, lava, paint(0.2, 0.12, 0.09), MASONRY, 5);
    const [x, y] = local(outline.reduce((a, b) => (b[0] < a[0] ? b : a))); // the end towards the sea
    const [mx, my] = local(middle(outline));
    const far = Math.hypot(mx - x, my - y);
    const [sx, sy] = [x + ((mx - x) / far) * 4, y + ((my - y) / far) * 4];
    const base = top - 7;
    solid.box(sx, sy, base - 2, base + 15, 5, 5, 0.3, lava);
    solid.box(sx, sy, base + 15, base + 21, 4.2, 4.2, 0.3, WHITE);
    for (let k = 0; k < 4; k++) solid.box(sx + Math.cos(0.3 + k * 1.571) * 2.1, sy + Math.sin(0.3 + k * 1.571) * 2.1, base + 16.5,
      base + 19.5, 0.2, 1.4, 0.3 + k * 1.571, BLACK);
    solid.turned(sx, sy, base + 21, [[2.7, 0], [1.5, 3], [0, 13]], WHITE, 8);
  });
}
