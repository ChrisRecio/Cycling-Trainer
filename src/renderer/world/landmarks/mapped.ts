import * as THREE from 'three';
import { hash } from '../noise';
import { area, middle, paint, type Point } from '../solid';
import { BLACK, RED, SLATE, STEEL, WHITE } from './paints';
import { Site, v } from './site';

/** The tall buildings of a skyline, each with its real outline and height. */
export function city(site: Site, list: number[][]): void {
  const blocks = new Map<string, { outline: Point[]; tall: number; k: number }[]>();
  list.forEach(([tall, ...rest], k) => {
    const outline = site.local(rest);
    if (!site.near(outline[0])) return;
    const id = `${Math.floor(outline[0][0] / 2500)},${Math.floor(outline[0][1] / 2500)}`;
    blocks.set(id, [...blocks.get(id) ?? [], { outline, tall, k }]);
  });
  const colours = [paint(0.34, 0.4, 0.42), paint(0.4, 0.39, 0.36), paint(0.22, 0.28, 0.32), paint(0.52, 0.5, 0.46),
    paint(0.28, 0.33, 0.34), paint(0.36, 0.27, 0.22)];
  for (const block of blocks.values()) {
    const origin = block[0].outline[0];
    site.place(origin, 12000, ({ walls, local }) => {
      for (const { outline, tall, k } of block) {
        const [low] = site.under(outline);
        const c = middle(outline);
        site.ground.clear(c, Math.sqrt(area(outline)) * 0.8);
        const shape = outline.map(local);
        const colour = colours[Math.floor(hash(k, 3) * colours.length)];
        walls.prism(shape, low - 9, low + tall * 0.95, colour, { panes: 0.75 + 0.25 * hash(k, 4), roof: SLATE });
        const [x, y] = local(c);
        const wide = Math.sqrt(area(outline)) * 0.4;
        walls.box(x, y, low + tall * 0.95, low + tall, wide, wide, 0.4, colour);
      }
    });
  }
}

/** The painted houses of a ski village. */
export function resort(site: Site, list: number[][]): void {
  const houses = list.map(([tall, ...rest]) => ({ tall, outline: site.local(rest) })).filter((h) => site.near(h.outline[0])
    && site.ground.sample(...middle(h.outline)).roadDistance > 14);
  if (!houses.length) return;
  const colours = [paint(0.62, 0.42, 0.18), paint(0.6, 0.52, 0.36), paint(0.45, 0.2, 0.14), paint(0.3, 0.38, 0.44), paint(0.62, 0.58, 0.5),
    paint(0.36, 0.42, 0.3)];
  const roofs = [paint(0.32, 0.07, 0.05), paint(0.07, 0.17, 0.12), paint(0.09, 0.12, 0.17), paint(0.14, 0.13, 0.13),
    paint(0.3, 0.12, 0.05)];
  site.place(houses[0].outline[0], 6000, ({ walls, local }) => {
    houses.forEach(({ tall, outline }, k) => {
      const [low, high] = site.under(outline);
      site.ground.clear(middle(outline), Math.sqrt(area(outline)) * 0.75 + 4);
      const eaves = Math.max(5, tall * 0.78);
      walls.prism(outline.map(local), low - 5, high + eaves, colours[k % colours.length],
        { panes: 0.62, roof: roofs[Math.floor(hash(k, 8) * roofs.length)], rise: Math.min(6, 2.5 + tall * 0.3), run: 5.5 });
    });
  });
}

/** A chairlift or gondola: pylons, two cables and what hangs from them. */
export function lift(site: Site, line: Point[], gondola: boolean): void {
  if (!site.near(line[0], 5000)) return;
  const spots: { p: Point; h: number; turn: number }[] = [];
  const EVERY = 95;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(long / EVERY));
    const turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
    for (let k = i === 1 ? 0 : 1; k <= n; k++) {
      const p: Point = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      spots.push({ p, h: site.height(p) + (gondola ? 11 : 9), turn });
    }
  }
  // The cable cannot dip and jump with every hollow.
  for (let r = 0; r < 2; r++) for (let i = 1; i < spots.length - 1; i++) spots[i].h = Math.max(spots[i].h,
    (spots[i - 1].h + spots[i + 1].h) / 2 - 1.5);
  const origin = line[0];
  const cable: number[] = [];
  const wide = gondola ? 3 : 2.3;
  site.place(origin, 4500, ({ solid, local }) => {
    spots.forEach(({ p, h, turn }, i) => {
      const [x, y] = local(p);
      const across: Point = [-Math.sin(turn), Math.cos(turn)];
      const ends = i === 0 || i === spots.length - 1;
      const foot = site.height(p) - 2;
      if (ends) solid.box(x, y, foot, h + 1.5, 12, 7, turn, gondola ? paint(0.3, 0.32, 0.34) : paint(0.12, 0.2, 0.16));
      else {
        solid.beam(v(x, foot, y), v(x, h, y), 0.8, STEEL);
        solid.beam(v(x - across[0] * wide, h, y - across[1] * wide), v(x + across[0] * wide, h, y + across[1] * wide), 0.45, STEEL);
      }
      if (!i) return;
      const [px, py] = local(spots[i - 1].p);
      for (const s of [-wide, wide]) {
        cable.push(px + across[0] * s, spots[i - 1].h, -(py + across[1] * s), x + across[0] * s, h, -(y + across[1] * s));
        const long = Math.hypot(x - px, y - py);
        const gap = gondola ? 60 : 26;
        for (let d = gap / 2; d < long; d += gap) {
          const f = d / long;
          const [cx, cy, ch] = [px + (x - px) * f + across[0] * s, py + (y - py) * f + across[1] * s,
            spots[i - 1].h + (h - spots[i - 1].h) * f];
          solid.beam(v(cx, ch, cy), v(cx, ch - 2, cy), 0.1, STEEL);
          if (gondola) solid.box(cx, cy, ch - 4, ch - 2, 2, 1.7, turn, hash(i, d) < 0.5 ? RED : WHITE);
          else {
            solid.box(cx, cy, ch - 2.7, ch - 2.5, 0.6, 2.2, turn, BLACK);
            solid.box(cx - Math.cos(turn) * 0.3, cy - Math.sin(turn) * 0.3, ch - 2.5, ch - 1.9, 0.1, 2.2, turn, BLACK);
          }
        }
      }
    });
  }, [new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(cable, 3)), site.wire)]);
}
