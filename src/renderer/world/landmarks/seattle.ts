import { smoothstep } from '../noise';
import { light } from '../sky';
import { paint, type Point } from '../solid';
import { Horizon } from './horizon';
import { CONCRETE, STEEL, WHITE } from './paints';
import { Site, v } from './site';

/** The two floating bridges that carry Interstate 90 over Lake Washington, and how wide each is. */
const BRIDGES: [Point[], number][] = [
  [[[-122.288, 47.58995], [-122.2857, 47.5899213], [-122.2566563, 47.5892808], [-122.2528, 47.5893141]], 19],
  [[[-122.2883, 47.59043], [-122.2820214, 47.5902829], [-122.2573462, 47.5897334], [-122.2527353, 47.589719]], 32],
];

export function seattle(site: Site): void {
  const needle = site.at(-122.3493036, 47.6205063);
  if (site.near(needle, 9500)) {
    site.glimpse(needle, 9000, 10);
    site.place(needle, 12500, ({ solid }) => {
      const h = site.height(needle);
      for (let k = 0; k < 3; k++) {
        const leg = (r: number, up: number) => v(Math.cos(k * 2.094) * r, h + up, Math.sin(k * 2.094) * r);
        for (const [r0, a, r1, b] of [[16, -4, 5, 60], [5, 60, 3.6, 113], [3.6, 113, 9, 152]]) solid.beam(leg(r0, a), leg(r1, b),
          2.6, WHITE);
      }
      solid.turned(0, 0, h, [[2.6, 0], [2.6, 150]], WHITE, 8);
      solid.turned(0, 0, h + 148, [[5, 0], [18, 5], [21, 7], [21, 8.5], [14, 10], [12, 14], [3, 17], [1, 22], [0.3, 36]], WHITE, 28);
    });
  }
  for (const [list, wide] of BRIDGES) {
    const line = list.map(([lon, lat]) => site.at(lon, lat));
    if (!site.near(line[0])) continue;
    site.place(line[1], 9000, ({ solid, local }) => {
      const total = Math.hypot(line[3][0] - line[0][0], line[3][1] - line[0][1]);
      const mid: Point = [(line[1][0] + line[2][0]) / 2, (line[1][1] + line[2][1]) / 2];
      const water = site.ground.sample(...mid).lake?.level ?? site.height(mid);
      let gone = 0;
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.ceil(long / 60);
        const at = (k: number, up: number) => {
          const f = k / n;
          const [x, y] = local([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
          const edge = Math.min(gone + long * f, total - gone - long * f);
          return v(x, water + up + 7 * (1 - smoothstep(60, 330, edge)), y);
        };
        for (let k = 0; k < n; k++) {
          solid.beam(at(k, 4), at(k + 1, 4), wide, paint(0.24, 0.24, 0.235), 0.9);
          solid.beam(at(k, 1), at(k + 1, 1), wide * 0.86, CONCRETE, 3.4);
          solid.beam(at(k, 4), at(k, 13), 0.3, STEEL);
        }
        gone += long;
      }
    });
  }
}

/** Mount Rainier on the horizon, within a hundred kilometres or so and on a clear day. */
export function rainier(site: Site): Horizon | null {
  const [x, y] = site.road[0];
  const peak = site.at(-121.7603, 46.8523);
  return Math.hypot(peak[0] - x, peak[1] - y) < 110000 && light.cover === 0 ? new Horizon(peak, 4392) : null;
}
