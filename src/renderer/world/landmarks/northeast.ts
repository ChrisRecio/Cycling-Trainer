import * as THREE from 'three';
import { middle, paint, type Point } from '../solid';
import { masts } from './masts';
import { BLACK, CONCRETE, MASONRY, SLATE, STEEL, STONE, TIMBER, WHITE } from './paints';
import { Site, v } from './site';

/** The stone castle at the end of the road up Whiteface, and the round weather station on the summit. */
export function whiteface(site: Site, castle: number[], station: number[]): void {
  if (!site.near(site.local(castle)[0])) return;
  const outline = site.beside(site.local(castle), 7); // the mapped road ends against its wall
  site.glimpse(middle(outline), 220);
  site.place(outline[0], 5000, ({ solid, walls, local }) => {
    const top = site.building(walls, local, outline, 5.6, STONE, STONE, MASONRY, 0);
    const shape = outline.map(local);
    shape.forEach((p, i) => {
      const q = shape[(i + 1) % shape.length];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      for (let d = 0.6; d < long; d += 2) {
        const f = d / long;
        solid.box(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, top - 0.2, top + 0.9, 1, 0.6,
          Math.atan2(q[1] - p[1], q[0] - p[0]), STONE);
      }
    });
    // The round corner turret is drawn on the map as a bulge in the outline.
    const [x, y] = shape.reduce((far, p) => (p[0] < far[0] ? p : far));
    solid.turned(x, y, top - 9, [[2.4, 0], [2.4, 11], [2.8, 11], [2.8, 12.2], [0, 12.2]], STONE, 14);
  });
  const ring = site.local(station);
  const c = middle(ring);
  site.glimpse(c, 700);
  site.place(c, 9000, ({ solid }) => {
    const h = site.height(c);
    const grey = paint(0.46, 0.46, 0.45);
    solid.turned(0, 0, h - 4, [[3.9, 0], [3.9, 14], [4.5, 14.2], [4.5, 15], [0, 15]], grey, 24);
    for (const up of [2.5, 5.5, 8.5]) for (let k = 0; k < 8; k++) solid.box(Math.cos(k * 0.785) * 3.85, Math.sin(k * 0.785) * 3.85, h + up,
      h + up + 1.3, 0.3, 1, k * 0.785, BLACK);
    solid.turned(1.4, 0, h + 11, [[1.5, 0], [1.5, 2.2], [0, 3]], WHITE, 14);
    solid.beam(v(-1.5, h + 11, 0), v(-1.5, h + 20, 0), 0.16, STEEL);
  });
  site.ground.clear(c, 14);
}

export function washington(site: Site, sites: Record<string, number[]>, rails: number[][]): void {
  const summit = site.local(sites['Sherman Adams Summit Building']);
  if (!site.near(summit[0])) return;
  site.ground.clear(summit[0], 420); // no tree grows up here
  site.place(summit[0], 9000, ({ solid, walls, local }) => {
    const top = site.building(walls, local, summit, 5.5, paint(0.42, 0.41, 0.39), paint(0.36, 0.35, 0.34), 0.7, 0);
    // The round lookout at the west end, with the weather observatory's instruments.
    const [x, y] = local(site.at(-71.303030, 44.270845));
    solid.turned(x, y, top - 9, [[4.7, 0], [4.7, 15], [5.1, 15.2], [5.1, 16.2], [0, 16.2]], CONCRETE, 22);
    solid.beam(v(x, top + 7, y), v(x, top + 14, y), 0.3, STEEL);
    site.building(walls, local, site.local(sites['Tip Top House']), 2.8, STONE, SLATE, MASONRY, 2.2);
    site.building(walls, local, site.local(sites['Summit Stage Office']), 3, TIMBER, SLATE, 0.3, 2.4);
  });
  masts(site, [[-71.3041505, 44.2704378, 36], [-71.3038365, 44.2698453, 30]]);
  // The cog railway climbs on a timber trestle all the way.
  for (const list of rails) {
    const line = site.local(list);
    site.place(line[0], 5000, ({ solid, local }) => {
      let last: THREE.Vector3 | null = null;
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const n = Math.max(1, Math.round(long / 18));
        for (let k = 0; k <= n; k++) {
          const p: Point = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
          const h = site.height(p);
          const [x, y] = local(p);
          const at = v(x, h + 2.4, y);
          if (last && last.distanceTo(at) > 1) {
            solid.beam(last, at, 2.4, TIMBER, 0.45);
            solid.beam(v(x, h - 2, y), at, 1.8, TIMBER, 0.4);
          }
          last = at;
        }
      }
    });
  }
}
