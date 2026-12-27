import * as THREE from 'three';
import type { Course } from '../../shared/course';
import type { Ground } from './ground';
import type { Runs } from './land';
import { hash, smoothstep } from './noise';
import { RunMap } from './runs';
import { snowcapped, snowy } from './season';
import { glsl, light } from './sky';
import { area, middle, paint, type Point, Solid } from './solid';

/**
 * Real places beside the routes, where they really stand. Outlines and lines come from tools/courses/landmarks.py;
 * the places people know by sight are drawn by hand below, to their real sizes.
 */
export interface LandmarkData {
  towers: number[][]; village: number[][]; runs: number[][]; slopes: number[][]; lifts: number[][]; rails: number[][]; sites: Record<string, number[]>;
}

const NEAR = 8500; // metres from the road beyond which a landmark is left out
const v = (x: number, h: number, y: number) => new THREE.Vector3(x, h, -y);

const CONCRETE = paint(0.5, 0.48, 0.44);
const WHITE = paint(0.8, 0.8, 0.77);
const BLACK = paint(0.03, 0.03, 0.035);
const RED = paint(0.5, 0.045, 0.03);
const STONE = paint(0.27, 0.25, 0.23);
const STEEL = paint(0.34, 0.36, 0.38);
const TIMBER = paint(0.16, 0.115, 0.075);
const SLATE = paint(0.1, 0.11, 0.12);
/** Given for the share of windows, it stands for a wall of rough stone. */
const MASONRY = -1;
const GLASS = paint(0.24, 0.3, 0.34);

/** Whole numbers from the file, back to longitude and latitude. */
export function unpack(list: number[]): Point[] {
  let [x, y] = list;
  const out: Point[] = [[x / 1e5, y / 1e5]];
  for (let i = 2; i < list.length; i += 2) out.push([(x += list[i]) / 1e5, (y += list[i + 1]) / 1e5]);
  return out;
}

export class Landmarks {
  /** Each is placed by the world like a tile. */
  readonly groups: THREE.Group[] = [];
  /** Where ski runs are cut through the woods, for the land's own material. */
  readonly runs: Runs | null = null;
  private readonly road: Point[] = [];
  private readonly solid = tall(snowcapped(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 0.95));
  private readonly walls = facade();
  private readonly wire = new THREE.LineBasicMaterial({ color: 0x24282b });
  private horizon: Horizon | null = null;

  constructor(private readonly course: Course, private readonly ground: Ground, data: LandmarkData) {
    const every = Math.max(1, Math.round(150 / course.step));
    for (let i = 0; i < course.n; i += every) this.road.push([course.x[i], course.y[i]]);

    const lines = data.runs.map((r) => this.local(r)).filter((l) => this.near(l[0]));
    const fields = data.slopes.map((r) => this.local(r)).filter((l) => this.near(l[0]));
    if (lines.length + fields.length) {
      const map = new RunMap(lines, fields);
      ground.runs = map;
      const picture = new THREE.DataTexture(map.data, map.width, map.height, THREE.RedFormat);
      picture.unpackAlignment = 1;
      picture.magFilter = THREE.LinearFilter;
      picture.minFilter = THREE.LinearMipmapLinearFilter;
      picture.generateMipmaps = true;
      picture.anisotropy = 8;
      picture.needsUpdate = true;
      const [w, h] = [map.width * map.step, map.height * map.step];
      // The drawn world runs south where the map runs north.
      this.runs = { picture, place: new THREE.Vector4(map.x, -map.y, 1 / w, -1 / h) };
    }

    this.city(data.towers);
    this.resort(data.village);
    for (const l of data.lifts) this.lift(this.local(l.slice(1)), l[0] === 1);
    const { sites } = data;
    this.skiJumps(sites['Intervales Base Lodge']);
    this.whiteface(sites['Whiteface Castle'], sites['Whiteface Mountain Observatory']);
    this.washington(sites, data.rails);
    this.diablo(sites['Summit Building']);
    this.golden(sites['Buffalo Bill Memorial Museum']);
    this.kona(sites['Mokuaikaua Church']);
    this.erie();
    this.vancouver();
    this.seattle();
    // Radio masts: Camp Fortune above the Gatineau Parkway, by its real height.
    this.masts([[-75.8497039, 45.5025393, 219]]);
  }

  /* ---------- helpers ---------- */

  private at(lon: number, lat: number): Point { return this.course.fromLonLat(lon, lat) as Point; }
  private local(list: number[]): Point[] { return unpack(list).map(([lon, lat]) => this.at(lon, lat)); }
  private near([x, y]: Point, reach = NEAR): boolean { return this.road.some((p) => Math.hypot(p[0] - x, p[1] - y) < reach); }
  private height([x, y]: Point): number { return this.ground.sample(x, y).height; }
  /**
   * Opens a few gaps in the trees through which riders heading for a landmark can see it, from up to `reach` metres away.
   * Roadside trees would hide almost everything otherwise.
   */
  private glimpse(p: Point, reach: number, spots = 4): void {
    const { course } = this;
    const from: Point[] = [];
    for (let d = 0; d < course.lapLength; d += 15) {
      if (course.gapAt(Math.floor(d / course.step))) continue; // between two separate roads
      const c = course.centre(d);
      const away = Math.hypot(p[0] - c.x, p[1] - c.y);
      if (away > reach || away < 20) continue;
      const h = course.segmentHeading(d);
      const ahead = ((p[0] - c.x) * Math.cos(h) + (p[1] - c.y) * Math.sin(h)) / away;
      if ((course.endless ? Math.abs(ahead) : ahead) > 0.77) from.push([c.x, c.y]);
    }
    for (let k = 0; k < Math.min(spots, from.length); k++) {
      const [x, y] = from[Math.floor(((k + 0.5) / spots) * from.length)];
      const away = Math.hypot(p[0] - x, p[1] - y);
      for (let t = 12; t < Math.min(away, 190); t += 12) this.ground.clear([x + ((p[0] - x) * t) / away, y + ((p[1] - y) * t) / away], 9 + t * 0.09);
    }
  }

  /** The lowest and highest ground under an outline. */
  private under(outline: Point[]): [number, number] {
    const h = outline.map((p) => this.height(p));
    return [Math.min(...h), Math.max(...h)];
  }

  /** Puts shapes into the world around `origin`, near which they were drawn, and stops drawing them beyond `reach` metres. */
  private place(origin: Point, reach: number, draw: (o: { solid: Solid; walls: Solid; local: (p: Point) => Point }) => void, extra: THREE.Object3D[] = []): THREE.Group {
    const solid = new Solid();
    const walls = new Solid();
    draw({ solid, walls, local: (p) => [p[0] - origin[0], p[1] - origin[1]] });
    const group = new THREE.Group();
    group.userData = { wx: origin[0], wy: origin[1], reach };
    for (const [s, m] of [[solid, this.solid], [walls, this.walls]] as const) {
      if (s.empty) continue;
      const mesh = new THREE.Mesh(s.geometry(), m);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (extra.length) group.add(...extra);
    this.groups.push(group);
    return group;
  }

  /* ---------- from the map ---------- */

  /** The tall buildings of a skyline, each with its real outline and height. */
  private city(list: number[][]): void {
    const blocks = new Map<string, { outline: Point[]; tall: number; k: number }[]>();
    list.forEach(([tall, ...rest], k) => {
      const outline = this.local(rest);
      if (!this.near(outline[0])) return;
      const id = `${Math.floor(outline[0][0] / 2500)},${Math.floor(outline[0][1] / 2500)}`;
      blocks.set(id, [...blocks.get(id) ?? [], { outline, tall, k }]);
    });
    const colours = [paint(0.34, 0.4, 0.42), paint(0.4, 0.39, 0.36), paint(0.22, 0.28, 0.32), paint(0.52, 0.5, 0.46), paint(0.28, 0.33, 0.34), paint(0.36, 0.27, 0.22)];
    for (const block of blocks.values()) {
      const origin = block[0].outline[0];
      this.place(origin, 12000, ({ walls, local }) => {
        for (const { outline, tall, k } of block) {
          const [low] = this.under(outline);
          const c = middle(outline);
          this.ground.clear(c, Math.sqrt(area(outline)) * 0.8);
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
  private resort(list: number[][]): void {
    const houses = list.map(([tall, ...rest]) => ({ tall, outline: this.local(rest) })).filter((h) => this.near(h.outline[0]) && this.ground.sample(...middle(h.outline)).roadDistance > 14);
    if (!houses.length) return;
    const colours = [paint(0.62, 0.42, 0.18), paint(0.6, 0.52, 0.36), paint(0.45, 0.2, 0.14), paint(0.3, 0.38, 0.44), paint(0.62, 0.58, 0.5), paint(0.36, 0.42, 0.3)];
    const roofs = [paint(0.32, 0.07, 0.05), paint(0.07, 0.17, 0.12), paint(0.09, 0.12, 0.17), paint(0.14, 0.13, 0.13), paint(0.3, 0.12, 0.05)];
    this.place(houses[0].outline[0], 6000, ({ walls, local }) => {
      houses.forEach(({ tall, outline }, k) => {
        const [low, high] = this.under(outline);
        this.ground.clear(middle(outline), Math.sqrt(area(outline)) * 0.75 + 4);
        const eaves = Math.max(5, tall * 0.78);
        walls.prism(outline.map(local), low - 5, high + eaves, colours[k % colours.length], { panes: 0.62, roof: roofs[Math.floor(hash(k, 8) * roofs.length)], rise: Math.min(6, 2.5 + tall * 0.3), run: 5.5 });
      });
    });
  }

  /** A chairlift or gondola: pylons, two cables and what hangs from them. */
  private lift(line: Point[], gondola: boolean): void {
    if (!this.near(line[0], 5000)) return;
    const spots: { p: Point; h: number; turn: number }[] = [];
    const EVERY = 95;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(long / EVERY));
      const turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        const p: Point = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        spots.push({ p, h: this.height(p) + (gondola ? 11 : 9), turn });
      }
    }
    // The cable cannot dip and jump with every hollow.
    for (let r = 0; r < 2; r++) for (let i = 1; i < spots.length - 1; i++) spots[i].h = Math.max(spots[i].h, (spots[i - 1].h + spots[i + 1].h) / 2 - 1.5);
    const origin = line[0];
    const cable: number[] = [];
    const wide = gondola ? 3 : 2.3;
    this.place(origin, 4500, ({ solid, local }) => {
      spots.forEach(({ p, h, turn }, i) => {
        const [x, y] = local(p);
        const across: Point = [-Math.sin(turn), Math.cos(turn)];
        const ends = i === 0 || i === spots.length - 1;
        const foot = this.height(p) - 2;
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
            const [cx, cy, ch] = [px + (x - px) * f + across[0] * s, py + (y - py) * f + across[1] * s, spots[i - 1].h + (h - spots[i - 1].h) * f];
            solid.beam(v(cx, ch, cy), v(cx, ch - 2, cy), 0.1, STEEL);
            if (gondola) solid.box(cx, cy, ch - 4, ch - 2, 2, 1.7, turn, hash(i, d) < 0.5 ? RED : WHITE);
            else {
              solid.box(cx, cy, ch - 2.7, ch - 2.5, 0.6, 2.2, turn, BLACK);
              solid.box(cx - Math.cos(turn) * 0.3, cy - Math.sin(turn) * 0.3, ch - 2.5, ch - 1.9, 0.1, 2.2, turn, BLACK);
            }
          }
        }
      });
    }, [new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(cable, 3)), this.wire)]);
  }

  private masts(list: [lon: number, lat: number, tall: number][]): void {
    for (const [lon, lat, tall] of list) {
      const p = this.at(lon, lat);
      if (!this.near(p)) continue;
      const h = this.height(p);
      const wide = Math.max(0.8, tall * 0.022);
      this.place(p, 11000, ({ solid }) => {
        // Three legs with braces between them, in bands of red and white as pilots see them.
        const leg = (k: number, up: number) => {
          const r = wide * (1 - 0.7 * (up / tall));
          return v(Math.cos(k * 2.094) * r, h + up, Math.sin(k * 2.094) * r);
        };
        const bays = Math.min(28, Math.ceil(tall / 6));
        for (let b = 0; b < bays; b++) {
          const [low, high] = [(b / bays) * tall - (b ? 0 : 3), ((b + 1) / bays) * tall];
          const colour = Math.floor((b / bays) * 7) % 2 ? WHITE : RED;
          for (let k = 0; k < 3; k++) {
            solid.beam(leg(k, low), leg(k, high), wide * 0.16, colour);
            solid.beam(leg(k, low), leg(k + 1, high), wide * 0.09, colour);
          }
        }
      });
      this.ground.clear(p, 12);
    }
  }

  /* ---------- Lake Placid ---------- */

  /** The Olympic ski jumps beside the road into Lake Placid, by the measurements of the two hills. */
  private skiJumps(lodge: number[]): void {
    const JUMPS = [
      { from: [-73.9670377, 44.2548755], to: [-73.9632017, 44.2565601], inrun: 98, table: 95 },
      { from: [-73.9662932, 44.2548836], to: [-73.963069, 44.256401], inrun: 89, table: 87 },
    ];
    const base = this.at(-73.9667, 44.2549);
    if (!this.near(base)) return;
    this.glimpse(base, 1500, 7);
    this.place(base, 7000, ({ solid, walls, local }) => {
      for (const j of JUMPS) {
        const a = this.at(j.from[0], j.from[1]);
        const b = this.at(j.to[0], j.to[1]);
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const u: Point = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
        const turn = Math.atan2(u[1], u[0]);
        /** `t` metres along the hill from the tower and `s` to its left. */
        const world = (t: number, s = 0): Point => [a[0] + u[0] * t - u[1] * s, a[1] + u[1] * t + u[0] * s];
        const point = (t: number, h: number, s = 0) => { const [x, y] = local(world(t, s)); return v(x, h, y); };
        const land = (t: number) => Math.max(this.height(world(t)), this.height(world(t, 7)), this.height(world(t, -7)));

        // The track, from the table back up: 11 degrees at the edge, curving to 35.
        const track: [t: number, h: number][] = [[j.table, land(j.table) + 3]];
        for (let run = 0; run < j.inrun; run += 2) {
          const slope = (11 + 24 * Math.min(1, Math.max(0, run - 6.5) / 40)) * (Math.PI / 180);
          const [t, h] = track[track.length - 1];
          track.push([t - 2 * Math.cos(slope), h + 2 * Math.sin(slope)]);
        }
        const WIDE = 2.6;
        track.forEach(([t, h], i) => {
          const n = track[i + 1] as [number, number] | undefined;
          if (n) {
            solid.quad(point(t, h, WIDE), point(t, h, -WIDE), point(n[0], n[1], -WIDE), point(n[0], n[1], WIDE), snowy() ? WHITE : paint(0.6, 0.62, 0.6));
            for (const s of [-WIDE, WIDE]) {
              solid.quad(point(t, h - 1.6, s), point(n[0], n[1] - 1.6, s), point(n[0], n[1] + 0.9, s), point(t, h + 0.9, s), CONCRETE);
            }
            solid.quad(point(t, h - 1.6, -WIDE), point(t, h - 1.6, WIDE), point(n[0], n[1] - 1.6, WIDE), point(n[0], n[1] - 1.6, -WIDE), CONCRETE);
          }
          const foot = this.height(world(t)) - 3;
          if (i % 7 === 3 && h - foot > 6) {
            for (const s of [-1, 1]) solid.beam(point(t, foot, s * (WIDE + (h - foot) * 0.05)), point(t, h - 1.4, s * (WIDE - 0.4)), 0.9, CONCRETE);
            for (let up = foot + 9; up < h - 4; up += 9) solid.beam(point(t, up, -WIDE), point(t, up, WIDE), 0.5, CONCRETE);
          }
        });

        // The tower with its lift, and the glazed deck where the jumpers start.
        const [start, top] = track[track.length - 1];
        const [x, y] = local(world(start - 4.2));
        const foot = Math.min(this.height(world(start - 8)), this.height(world(start))) - 5;
        walls.box(x, y, foot, top + 6, 7.4, 7.6, turn, CONCRETE);
        for (const s of [-1, 1]) { const [px, py] = local(world(start - 4.2, s * 4.1)); walls.box(px, py, foot, top + 6, 2.2, 0.8, turn, paint(0.4, 0.38, 0.35)); }
        const [cx, cy] = local(world(start - 4.6));
        walls.box(cx, cy, top + 3.2, top + 4.1, 11.6, 11.6, turn, paint(0.36, 0.35, 0.33));
        walls.box(cx, cy, top + 4.1, top + 8, 10.8, 10.8, turn, GLASS, 1);
        walls.box(cx, cy, top + 8, top + 9.2, 11.8, 11.8, turn, paint(0.36, 0.35, 0.33));
        solid.beam(v(cx, top + 9, cy), v(cx, top + 17, cy), 0.25, STEEL);

        // The landing hill: snow in winter, green plastic mats the rest of the year.
        const cover = snowy() ? paint(0.8, 0.84, 0.88) : paint(0.1, 0.19, 0.08);
        const lap: { t: number; h: number; w: number }[] = [];
        for (let t = j.table + 2; t < Math.min(long - 20, j.table + 235); t += 6) lap.push({ t, h: land(t) + 0.7, w: 5 + 7 * smoothstep(j.table, j.table + 130, t) });
        for (let i = 1; i < lap.length; i++) {
          const [p, q] = [lap[i - 1], lap[i]];
          solid.quad(point(p.t, p.h, p.w), point(p.t, p.h, -p.w), point(q.t, q.h, -q.w), point(q.t, q.h, q.w), cover);
          for (const s of [-1, 1]) solid.quad(point(p.t, p.h - 7, s * (p.w + 3)), point(q.t, q.h - 7, s * (q.w + 3)), point(q.t, q.h, s * q.w), point(p.t, p.h, s * p.w), cover);
        }
        solid.quad(point(lap[0].t, lap[0].h - 6, -5), point(lap[0].t, lap[0].h - 6, 5), point(lap[0].t, lap[0].h, 5), point(lap[0].t, lap[0].h, -5), CONCRETE);
        for (let t = -10; t < long; t += 22) this.ground.clear(world(t), 24);
      }
      // The judges' tower stands beside the bigger hill.
      const a = this.at(-73.9655, 44.2560);
      const h = this.height(a);
      const [x, y] = local(a);
      walls.box(x, y, h - 4, h + 13, 5, 7, 0.45, CONCRETE);
      walls.box(x, y, h + 6, h + 13, 5.6, 7.6, 0.45, WHITE, 0.8);
      this.building(walls, local, this.local(lodge), 6, paint(0.3, 0.22, 0.15), paint(0.09, 0.14, 0.11), 0.5, 3);
    });
  }

  /** The same outline, moved straight back from the road until all of it stands `gap` metres clear. */
  private beside(outline: Point[], gap: number): Point[] {
    const [ux, uy] = this.facing(middle(outline));
    let out = outline;
    for (let k = 0; k < 40 && out.some((p) => this.ground.sample(...p).roadDistance < gap); k++) out = out.map(([x, y]): Point => [x - ux, y - uy]);
    return out;
  }

  /** A plain building on its real outline. */
  private building(to: Solid, local: (p: Point) => Point, outline: Point[], tall: number, wall: THREE.Color, roof: THREE.Color, panes: number, rise: number): number {
    const [low, high] = this.under(outline);
    to.prism(outline.map(local), low - 4, high + tall, wall, { panes, roof, rise, run: 4 });
    this.ground.clear(middle(outline), Math.sqrt(Math.abs(area(outline))) * 0.8 + 3);
    return high + tall;
  }

  /** The stone castle at the end of the road up Whiteface, and the round weather station on the summit. */
  private whiteface(castle: number[], station: number[]): void {
    if (!this.near(this.local(castle)[0])) return;
    const outline = this.beside(this.local(castle), 7); // the mapped road ends against its wall
    this.glimpse(middle(outline), 220);
    this.place(outline[0], 5000, ({ solid, walls, local }) => {
      const top = this.building(walls, local, outline, 5.6, STONE, STONE, MASONRY, 0);
      const shape = outline.map(local);
      shape.forEach((p, i) => {
        const q = shape[(i + 1) % shape.length];
        const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
        for (let d = 0.6; d < long; d += 2) {
          const f = d / long;
          solid.box(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, top - 0.2, top + 0.9, 1, 0.6, Math.atan2(q[1] - p[1], q[0] - p[0]), STONE);
        }
      });
      // The round corner turret is drawn on the map as a bulge in the outline.
      const [x, y] = shape.reduce((far, p) => (p[0] < far[0] ? p : far));
      solid.turned(x, y, top - 9, [[2.4, 0], [2.4, 11], [2.8, 11], [2.8, 12.2], [0, 12.2]], STONE, 14);
    });
    const ring = this.local(station);
    const c = middle(ring);
    this.glimpse(c, 700);
    this.place(c, 9000, ({ solid }) => {
      const h = this.height(c);
      const grey = paint(0.46, 0.46, 0.45);
      solid.turned(0, 0, h - 4, [[3.9, 0], [3.9, 14], [4.5, 14.2], [4.5, 15], [0, 15]], grey, 24);
      for (const up of [2.5, 5.5, 8.5]) for (let k = 0; k < 8; k++) solid.box(Math.cos(k * 0.785) * 3.85, Math.sin(k * 0.785) * 3.85, h + up, h + up + 1.3, 0.3, 1, k * 0.785, BLACK);
      solid.turned(1.4, 0, h + 11, [[1.5, 0], [1.5, 2.2], [0, 3]], WHITE, 14);
      solid.beam(v(-1.5, h + 11, 0), v(-1.5, h + 20, 0), 0.16, STEEL);
    });
    this.ground.clear(c, 14);
  }

  /* ---------- Mount Washington ---------- */

  private washington(sites: Record<string, number[]>, rails: number[][]): void {
    const summit = this.local(sites['Sherman Adams Summit Building']);
    if (!this.near(summit[0])) return;
    this.ground.clear(summit[0], 420); // no tree grows up here
    this.place(summit[0], 9000, ({ solid, walls, local }) => {
      const top = this.building(walls, local, summit, 5.5, paint(0.42, 0.41, 0.39), paint(0.36, 0.35, 0.34), 0.7, 0);
      // The round lookout at the west end, with the weather observatory's instruments.
      const [x, y] = local(this.at(-71.303030, 44.270845));
      solid.turned(x, y, top - 9, [[4.7, 0], [4.7, 15], [5.1, 15.2], [5.1, 16.2], [0, 16.2]], CONCRETE, 22);
      solid.beam(v(x, top + 7, y), v(x, top + 14, y), 0.3, STEEL);
      this.building(walls, local, this.local(sites['Tip Top House']), 2.8, STONE, SLATE, MASONRY, 2.2);
      this.building(walls, local, this.local(sites['Summit Stage Office']), 3, TIMBER, SLATE, 0.3, 2.4);
    });
    this.masts([[-71.3041505, 44.2704378, 36], [-71.3038365, 44.2698453, 30]]);
    // The cog railway climbs on a timber trestle all the way.
    for (const list of rails) {
      const line = this.local(list);
      this.place(line[0], 5000, ({ solid, local }) => {
        let last: THREE.Vector3 | null = null;
        for (let i = 1; i < line.length; i++) {
          const [a, b] = [line[i - 1], line[i]];
          const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const n = Math.max(1, Math.round(long / 18));
          for (let k = 0; k <= n; k++) {
            const p: Point = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
            const h = this.height(p);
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

  /* ---------- the West ---------- */

  /** The sandstone museum on top of Mount Diablo, with its beacon. */
  private diablo(site: number[]): void {
    const outline = this.local(site);
    if (!this.near(outline[0])) return;
    const sand = paint(0.42, 0.34, 0.24);
    this.glimpse(middle(outline), 260);
    this.place(outline[0], 9000, ({ solid, walls, local }) => {
      const top = this.building(walls, local, outline, 5, sand, paint(0.34, 0.29, 0.22), MASONRY, 0);
      const [x, y] = local(this.at(-121.914147, 37.881692));
      solid.turned(x, y, top - 7, [[4.3, 0], [4.1, 11.5], [4.5, 11.7], [4.5, 12.8], [0, 12.8]], sand, 8);
      solid.turned(x, y, top + 5.5, [[1.2, 0], [1.2, 2.4], [0, 3.2]], GLASS, 10);
    });
  }

  /** Golden: the white M of the School of Mines on Mount Zion, the television masts and Buffalo Bill's museum. */
  private golden(museum: number[]): void {
    const peak = this.at(-105.24189, 39.74368);
    if (!this.near(peak)) return;
    // The maps don't give its place on the mountain, so it lies on the steepest part of the side facing the town.
    const town = this.at(-105.2211, 39.7555);
    const far = Math.hypot(town[0] - peak[0], town[1] - peak[1]);
    const u: Point = [(town[0] - peak[0]) / far, (town[1] - peak[1]) / far];
    const fall = (t: number) => this.height([peak[0] + u[0] * (t - 25), peak[1] + u[1] * (t - 25)]) - this.height([peak[0] + u[0] * (t + 25), peak[1] + u[1] * (t + 25)]);
    let out = 60;
    for (let t = 60; t < 700; t += 10) if (fall(t) > fall(out)) out = t;
    const c: Point = [peak[0] + u[0] * out, peak[1] + u[1] * out];
    this.place(c, 7000, ({ solid }) => {
      const stones = paint(0.86, 0.86, 0.83);
      // The letter lies on the slope, 32 metres each way: four strokes of small slabs.
      const strokes: [number, number, number, number][] = [[-14, -16, -14, 16], [-14, 16, 0, -4], [0, -4, 14, 16], [14, -16, 14, 16]];
      const on = (s: number, t: number) => {
        const p: Point = [-u[1] * -s - u[0] * t, u[0] * -s - u[1] * t]; // reads the right way up from the town
        return v(p[0], this.height([c[0] + p[0], c[1] + p[1]]) + 1.1, p[1]);
      };
      for (const [s0, t0, s1, t1] of strokes) {
        for (let k = 0; k < 14; k++) {
          const at = (f: number, w: number) => on(s0 + (s1 - s0) * f + w, t0 + (t1 - t0) * f);
          solid.quad(at(k / 14, -2.4), at(k / 14, 2.4), at((k + 1) / 14, 2.4), at((k + 1) / 14, -2.4), stones);
        }
      }
    });
    this.ground.clear(c, 30);
    this.glimpse(c, 1500, 6);
    this.masts([[-105.2442089, 39.7203202, 90], [-105.2378137, 39.7291572, 75], [-105.2360875, 39.7289151, 60], [-105.2349339, 39.7300867, 110], [-105.2358743, 39.7326294, 70], [-105.2372603, 39.7331264, 55]]);
    const outline = this.local(museum);
    this.place(outline[0], 4000, ({ walls, local }) => { this.building(walls, local, outline, 5, TIMBER, SLATE, 0.4, 2.5); });
  }

  /** Mokuaikaua Church in Kailua: black lava walls and a white steeple. */
  private kona(site: number[]): void {
    const outline = this.local(site);
    if (!this.near(outline[0])) return;
    this.place(outline[0], 5000, ({ solid, walls, local }) => {
      const lava = paint(0.13, 0.12, 0.115);
      const top = this.building(walls, local, outline, 7, lava, paint(0.2, 0.12, 0.09), MASONRY, 5);
      const [x, y] = local(outline.reduce((a, b) => (b[0] < a[0] ? b : a))); // the end towards the sea
      const [mx, my] = local(middle(outline));
      const far = Math.hypot(mx - x, my - y);
      const [sx, sy] = [x + ((mx - x) / far) * 4, y + ((my - y) / far) * 4];
      const base = top - 7;
      solid.box(sx, sy, base - 2, base + 15, 5, 5, 0.3, lava);
      solid.box(sx, sy, base + 15, base + 21, 4.2, 4.2, 0.3, WHITE);
      for (let k = 0; k < 4; k++) solid.box(sx + Math.cos(0.3 + k * 1.571) * 2.1, sy + Math.sin(0.3 + k * 1.571) * 2.1, base + 16.5, base + 19.5, 0.2, 1.4, 0.3 + k * 1.571, BLACK);
      solid.turned(sx, sy, base + 21, [[2.7, 0], [1.5, 3], [0, 13]], WHITE, 8);
    });
  }

  /* ---------- lights and the lakes ---------- */

  private lighthouse(lon: number, lat: number, o: { tall: number; wide: number; top: number; sides: number; colour: THREE.Color; band?: THREE.Color; lamp?: THREE.Color; turn?: number }): void {
    const p = this.at(lon, lat);
    if (!this.near(p, 5000)) return;
    const { tall, wide, top, sides, colour, band, lamp = BLACK, turn = 0 } = o;
    this.ground.clear(p, 10);
    this.glimpse(p, 420);
    this.place(p, 6000, ({ solid }) => {
      const spot = this.ground.sample(...p);
      const h = spot.lake ? spot.lake.level + 1.5 : spot.height;
      const k = sides === 4 ? Math.SQRT1_2 : 0.5; // a square's corners stand farther out than its walls
      const ring = (up: number) => (wide + (top - wide) * (up / tall)) * k;
      const m = new THREE.Matrix4().makeRotationY(turn + (sides === 4 ? Math.PI / 4 : 0)).setPosition(0, h, 0);
      const part = (low: number, high: number, r0: number, r1: number, c: THREE.Color) => {
        solid.add(new THREE.CylinderGeometry(r1, r0, high - low, sides, 1).translate(0, (low + high) / 2, 0).toNonIndexed(), m, c);
      };
      part(-4, 0, wide * k * 1.25, wide * k * 1.25, CONCRETE);
      if (band) { part(0, tall * 0.55, ring(0), ring(tall * 0.55), colour); part(tall * 0.55, tall * 0.75, ring(tall * 0.55), ring(tall * 0.75), band); part(tall * 0.75, tall, ring(tall * 0.75), ring(tall), colour); } else part(0, tall, ring(0), ring(tall), colour);
      part(tall, tall + 0.35, top * 0.95, top * 0.95, lamp);
      solid.turned(0, 0, h + tall + 0.35, [[top * 0.36, 0], [top * 0.36, 2]], GLASS, 10);
      solid.turned(0, 0, h + tall + 2.3, [[top * 0.5, 0], [top * 0.12, 0.9], [0, 1.5]], lamp, 10);
    });
  }

  private erie(): void {
    const house = this.at(-80.11526, 42.16565);
    if (!this.near(house)) return;
    this.lighthouse(-80.1152627, 42.1657351, { tall: 17.5, wide: 4.2, top: 4, sides: 4, colour: WHITE, turn: 0.17 });
    this.lighthouse(-80.0710424, 42.1561641, { tall: 9, wide: 5, top: 2.6, sides: 4, colour: WHITE, band: BLACK });
    this.lighthouse(-80.0622339, 42.1439142, { tall: 13, wide: 6, top: 4, sides: 16, colour: paint(0.44, 0.38, 0.3) });
    this.place(house, 4000, ({ walls }) => {
      const h = this.height(house);
      walls.prism(([[-6, -10], [6, -10], [6, 1], [-6, 1]] as Point[]), h - 3, h + 6.4, paint(0.36, 0.12, 0.07), { panes: 0.42, roof: SLATE, rise: 3.6, run: 5.4 });
    });
    this.ground.clear(house, 16);
    const bay = this.at(-80.0914342, 42.1387496);
    this.place(bay, 9000, ({ solid }) => {
      const spot = this.ground.sample(...bay);
      const h = spot.lake ? spot.lake.level + 1.5 : spot.height;
      for (let k = 0; k < 4; k++) solid.beam(v(Math.cos(k * 1.571) * 4.5, h - 5, Math.sin(k * 1.571) * 4.5), v(Math.cos(k * 1.571) * 3.6, h + 50, Math.sin(k * 1.571) * 3.6), 1.1, WHITE);
      for (const [up, r] of [[14, 6.5], [38, 7.5], [47, 6]]) solid.turned(0, 0, h + up, [[0, 0], [r, 0.4], [r, 1.8], [0, 1.8]], WHITE, 8);
      solid.turned(0, 0, h + 49, [[5, 0], [3, 3.5], [0, 8]], paint(0.08, 0.2, 0.28), 8);
    });
  }

  /* ---------- Vancouver ---------- */

  private vancouver(): void {
    const south = this.at(-123.1419028, 49.3118075);
    if (!this.near(south)) return;
    const north = this.at(-123.1308831, 49.323792);
    const long = Math.hypot(north[0] - south[0], north[1] - south[1]);
    const u: Point = [(north[0] - south[0]) / long, (north[1] - south[1]) / long];
    const green = paint(0.2, 0.33, 0.24);
    this.glimpse([south[0] + u[0] * 460, south[1] + u[1] * 460], 1600, 7);
    // Lions Gate Bridge: 473 metres between towers 111 metres high, and 187 metres to each side.
    this.place(south, 11000, ({ solid }) => {
      const first = 187 + 38;
      const second = first + 473;
      const point = (t: number, h: number, s = 0) => v(u[0] * t - u[1] * s, h, u[1] * t + u[0] * s);
      const [low, end] = [this.height(south), this.height(north)];
      const mid = (first + second) / 2;
      const deck = (t: number) => (t < mid ? THREE.MathUtils.lerp(low + 1, 66, smoothstep(-60, mid, t)) : THREE.MathUtils.lerp(66, end + 7, smoothstep(mid, long + 150, t)));
      const STEP = 473 / 36;
      for (let t = 0; t < long; t += STEP) {
        const n = Math.min(long, t + STEP);
        solid.beam(point(t, deck(t)), point(n, deck(n)), 12.2, paint(0.13, 0.135, 0.14), 0.7);
        for (const s of [-6, 6]) {
          solid.beam(point(t, deck(t) + 1.2, s), point(n, deck(n) + 1.2, s), 0.35, green);
          solid.beam(point(t, deck(t) - 4, s), point(n, deck(n) - 4, s), 0.6, green);
          solid.beam(point(t, deck(t) - 4, s), point(n, deck(n), s), 0.4, green);
        }
      }
      const cable = (t: number) => {
        if (t < first) return THREE.MathUtils.lerp(deck(38), 110, (t - 38) / 187);
        if (t > second) return THREE.MathUtils.lerp(110, deck(second + 187), (t - second) / 187);
        return deck(mid) + 3 + (110 - deck(mid) - 3) * ((t - mid) / 236.5) ** 2;
      };
      for (let t = 38; t < second + 187 - 1; t += STEP) {
        for (const s of [-6.4, 6.4]) {
          solid.beam(point(t, cable(t), s), point(t + STEP, cable(t + STEP), s), 0.55, green);
          if (cable(t) - deck(t) > 3) solid.beam(point(t, deck(t), s), point(t, cable(t), s), 0.16, green);
        }
      }
      for (const t of [first, second]) {
        for (const s of [-1, 1]) solid.beam(point(t, -12, s * 9), point(t, 111, s * 6.8), 3, green);
        solid.box(...([u[0] * t, u[1] * t] as Point), -12, 6, 12, 32, Math.atan2(u[1], u[0]), CONCRETE);
        for (const h of [20, 48, 76, 109]) solid.beam(point(t, h, -8.6 + h * 0.018), point(t, h, 8.6 - h * 0.018), 2, green);
        for (const h of [20, 76]) for (const s of [-1, 1]) solid.beam(point(t, h, s * 8), point(t, h + (h > 50 ? 33 : 28), -s * 7.4), 1, green);
      }
      for (let t = second + 187; t < long - 20; t += 45) {
        const p: Point = [south[0] + u[0] * t, south[1] + u[1] * t];
        for (const s of [-5, 5]) solid.beam(point(t, this.height(p) - 4, s), point(t, deck(t) - 4, s), 1.6, CONCRETE);
      }
    });
    this.lighthouse(-123.1170478, 49.3010, { tall: 9, wide: 3.6, top: 3, sides: 4, colour: WHITE, band: RED, lamp: RED });
    this.lighthouse(-123.1414382, 49.3140056, { tall: 7, wide: 3.6, top: 3, sides: 4, colour: WHITE, band: RED, lamp: RED });

    // Siwash Rock, 18 metres of lava standing in the tide, with a few firs on top.
    const rock = this.at(-123.1560181, 49.3087515);
    this.glimpse(rock, 420);
    this.place(rock, 4000, ({ solid }) => {
      const spot = this.ground.sample(...rock);
      const h = spot.lake ? spot.lake.level : spot.height - 1;
      const g = new THREE.IcosahedronGeometry(1, 4);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        const rough = 1 + 0.22 * Math.sin(x * 5 + y * 3) * Math.cos(z * 6 - y * 2) + 0.1 * Math.sin(y * 17 + x * 9);
        p.setXYZ(i, x * 5 * rough * (1.1 - y * 0.35), y * 10 + 7.5, z * 4.4 * rough * (1.1 - y * 0.35));
      }
      g.computeVertexNormals();
      solid.add(g, new THREE.Matrix4().setPosition(0, h, 0), paint(0.17, 0.155, 0.135));
      for (const [x, y, t] of [[0.6, 0.4, 5], [-1.4, 0.8, 3.6], [0.4, -1.3, 3]]) {
        for (let k = 0; k < 3; k++) solid.turned(x, y, h + 16 + t * k * 0.24, [[t * (0.28 - k * 0.07), 0], [0, t * 0.5]], paint(0.03, 0.06, 0.028), 9);
      }
    });

    // The nine totem poles at Brockton Point: carved figures stacked to different heights.
    const poles = this.at(-123.12104, 49.29898);
    this.place(poles, 1200, ({ solid }) => {
      const tints = [paint(0.4, 0.05, 0.03), paint(0.02, 0.022, 0.025), paint(0.55, 0.52, 0.45), paint(0.03, 0.2, 0.17), paint(0.42, 0.27, 0.12), paint(0.55, 0.33, 0.03)];
      const cedar = paint(0.24, 0.15, 0.085);
      const [nx, ny] = this.facing(poles);
      const face = Math.atan2(ny, nx);
      for (let k = 0; k < 9; k++) {
        const across = (k - 4) * 4.2;
        const x = -ny * across + nx * 1.4 * Math.sin(k * 2);
        const y = nx * across + ny * 1.4 * Math.sin(k * 2);
        const base = this.height([poles[0] + x, poles[1] + y]);
        const tall = 5.5 + 7 * hash(k, 61);
        const figures = Math.round(tall / 1.9);
        const f = (out: number, side: number): Point => [x + nx * out - ny * side, y + ny * out + nx * side];
        solid.turned(x, y, base - 1, [[0.42, 0], [0.42, 1], [0.34, tall + 1], [0, tall + 1]], cedar, 12);
        for (let i = 0; i < figures; i++) {
          const low = base + (i * tall) / figures;
          const size = tall / figures;
          const tint = tints[Math.floor(hash(k * 9 + i, 62) * tints.length)];
          const other = tints[Math.floor(hash(k * 9 + i, 63) * tints.length)];
          solid.turned(x, y, low + size * 0.12, [[0.36, 0], [0.5, size * 0.12], [0.5, size * 0.62], [0.37, size * 0.76]], tint, 12);
          for (const s of [-1, 1]) {
            solid.box(...f(0.47, s * 0.2), low + size * 0.6, low + size * 0.72, 0.12, 0.2, face, WHITE);
            solid.box(...f(0.53, s * 0.2), low + size * 0.63, low + size * 0.69, 0.06, 0.09, face, BLACK);
            solid.box(...f(0.4, s * 0.42), low + size * 0.18, low + size * 0.42, 0.3, 0.16, face, other);
          }
          if (hash(k * 9 + i, 64) < 0.5) {
            const [bx, by] = f(0.72, 0);
            solid.add(new THREE.ConeGeometry(0.17, 0.75, 6), new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, face, -Math.PI / 2 - 0.35, 'YXZ')).setPosition(bx, low + size * 0.48, -by), tints[5]);
          } else solid.box(...f(0.5, 0), low + size * 0.44, low + size * 0.5, 0.12, 0.5, face, RED);
        }
        if (k % 3 === 0) { // a thunderbird with open wings
          for (const s of [-1, 1]) solid.box(...f(0.05, s * 1.1), base + tall - 1.2, base + tall - 0.3, 0.14, 1.7, face, tints[k % 2 ? 3 : 0]);
        }
      }
    });
    this.ground.clear(poles, 24);
  }

  /** The way from a spot to the nearest road, as a unit step. */
  private facing([x, y]: Point): Point {
    const e = 3;
    const at = (dx: number, dy: number) => this.ground.sample(x + dx, y + dy).roadDistance;
    const [gx, gy] = [at(-e, 0) - at(e, 0), at(0, -e) - at(0, e)];
    const l = Math.hypot(gx, gy);
    return l > 0.01 ? [gx / l, gy / l] : [1, 0];
  }

  /* ---------- Seattle ---------- */

  private seattle(): void {
    const needle = this.at(-122.3493036, 47.6205063);
    if (this.near(needle, 9500)) {
      this.glimpse(needle, 9000, 10);
      this.place(needle, 12500, ({ solid }) => {
        const h = this.height(needle);
        for (let k = 0; k < 3; k++) {
          const leg = (r: number, up: number) => v(Math.cos(k * 2.094) * r, h + up, Math.sin(k * 2.094) * r);
          for (const [r0, a, r1, b] of [[16, -4, 5, 60], [5, 60, 3.6, 113], [3.6, 113, 9, 152]]) solid.beam(leg(r0, a), leg(r1, b), 2.6, WHITE);
        }
        solid.turned(0, 0, h, [[2.6, 0], [2.6, 150]], WHITE, 8);
        solid.turned(0, 0, h + 148, [[5, 0], [18, 5], [21, 7], [21, 8.5], [14, 10], [12, 14], [3, 17], [1, 22], [0.3, 36]], WHITE, 28);
      });
    }
    // The two floating bridges that carry Interstate 90 over Lake Washington.
    for (const [list, wide] of [[[[-122.288, 47.58995], [-122.2857, 47.5899213], [-122.2566563, 47.5892808], [-122.2528, 47.5893141]], 19], [[[-122.2883, 47.59043], [-122.2820214, 47.5902829], [-122.2573462, 47.5897334], [-122.2527353, 47.589719]], 32]] as [Point[], number][]) {
      const line = list.map(([lon, lat]) => this.at(lon, lat));
      if (!this.near(line[0])) continue;
      this.place(line[1], 9000, ({ solid, local }) => {
        const total = Math.hypot(line[3][0] - line[0][0], line[3][1] - line[0][1]);
        const mid: Point = [(line[1][0] + line[2][0]) / 2, (line[1][1] + line[2][1]) / 2];
        const water = this.ground.sample(...mid).lake?.level ?? this.height(mid);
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
    const here = this.road[0];
    const peak = this.at(-121.7603, 46.8523);
    if (Math.hypot(peak[0] - here[0], peak[1] - here[1]) < 110000 && light.cover === 0) this.horizon = new Horizon(peak, 4392);
  }

  /* ---------- while riding ---------- */

  get distant(): THREE.Mesh | null { return this.horizon?.mesh ?? null; }

  /** Hides what is too far away to see, for a rider at x, y. */
  show(me: { x: number; y: number; z: number }): void {
    for (const g of this.groups) {
      const { wx, wy, reach } = g.userData as { wx: number; wy: number; reach: number };
      g.visible = Math.hypot(wx - me.x, wy - me.y) < reach;
    }
    this.horizon?.aim(me);
  }

  dispose(): void {
    for (const g of this.groups) g.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) (o.geometry as THREE.BufferGeometry).dispose(); });
    for (const m of [this.solid, this.walls, this.wire]) m.dispose();
    this.runs?.picture.dispose();
    this.horizon?.mesh.geometry.dispose();
  }
}

/** Tall things stand above the thickest haze and stay in sight for longer. */
function tall<M extends THREE.Material>(m: M): M {
  m.defines = { ...m.defines, CLEAR_AIR: '0.6' };
  return m;
}

/** Painted walls with rows of windows, worked out from the size of the wall. */
function facade(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  m.defines = { ...m.defines, USE_UV: '' };
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float panes; varying float vPanes;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPanes = panes;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPanes; float pane;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 bay = vUv / vec2(3.1, 3.6);
        vec2 soft = fwidth(bay) + 0.001;
        float close = 1.0 - smoothstep(0.15, 0.6, max(soft.x, soft.y));
        vec2 in_ = abs(fract(bay) - 0.5);
        vec2 edge = 1.0 - smoothstep(vec2(0.36, 0.31) - soft, vec2(0.36, 0.31) + soft, in_);
        // Far off, single windows melt into an even tone.
        pane = mix(edge.x * edge.y, 0.45, smoothstep(0.4, 1.1, max(soft.x, soft.y))) * max(0.0, vPanes);
        float who = fract(sin(dot(floor(bay), vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.94 + 0.06 * who), vec3(0.05, 0.065, 0.08) * (0.6 + 0.9 * who), pane);
        if (vPanes < -0.5) {
          // Courses of rough stones, each its own shade, with a low window here and there.
          vec2 at = vec2(vUv.x / 0.95, vUv.y / 0.46);
          at.x += 0.5 * mod(floor(at.y), 2.0) + 0.3 * fract(sin(floor(at.y) * 91.7) * 437.5);
          float shade = fract(sin(dot(floor(at), vec2(12.9898, 78.233))) * 43758.5453);
          vec2 gap = abs(fract(at) - 0.5);
          float joint = smoothstep(0.44, 0.49, max(gap.x + 0.02, gap.y));
          diffuseColor.rgb *= mix(1.0, (0.6 + 0.75 * shade) * (1.0 - 0.5 * joint), close);
          float hole = step(abs(fract(vUv.x / 5.2) - 0.5), 0.1) * step(abs(fract(vUv.y / 4.4) - 0.5), 0.17);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.035, 0.04), hole);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.14, pane);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.55 * pane;');
  };
  m.customProgramCacheKey = () => 'facade';
  return tall(snowcapped(m, 0.95));
}

/** A great mountain beyond the edge of the drawn land, at its true bearing and height above the horizon. */
class Horizon {
  readonly mesh: THREE.Mesh;

  constructor(private readonly at: Point, private readonly tall: number) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      vertexShader: 'varying vec2 vAt; void main() { vAt = vec2(position.x * 2.0, position.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vAt;
        float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(fract(sin(i * 91.7) * 4375.5), fract(sin((i + 1.0) * 91.7) * 4375.5), f); }
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          vec4 h = fract(sin(vec4(dot(i, vec2(12.99, 78.2)), dot(i + vec2(1, 0), vec2(12.99, 78.2)), dot(i + vec2(0, 1), vec2(12.99, 78.2)), dot(i + 1.0, vec2(12.99, 78.2)))) * 43758.5);
          return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
        void main() {
          float x = abs(vAt.x);
          // A broad dome with long, slightly hollow flanks.
          float line = (0.985 - 0.06 * smoothstep(0.0, 0.06, x)) * exp(-pow(x / 0.40, 1.35)) + 0.05 * (n1(vAt.x * 13.0) - 0.5) * smoothstep(0.05, 0.3, x) + 0.018 * (n1(vAt.x * 47.0) - 0.5);
          float inside = 1.0 - smoothstep(line - 0.006, line + 0.006, vAt.y);
          vec2 fall = vec2(vAt.x * 9.0 / (1.15 - vAt.y), vAt.y * 5.0);
          float ridge = n2(fall * vec2(2.0, 1.0)) * 0.6 + n2(fall * vec2(5.0, 2.2) + 4.0) * 0.4;
          vec3 snow = mix(vec3(0.42, 0.52, 0.7), ${glsl(light.sunColor.clone().multiplyScalar(0.95))}, smoothstep(0.3, 0.65, ridge + 0.25 * vAt.x * ${light.sun.x > 0 ? '1.0' : '-1.0'}));
          vec3 rock = vec3(0.16, 0.2, 0.27);
          vec3 col = mix(rock, snow, smoothstep(0.24, 0.5, vAt.y + 0.55 * (ridge - 0.5)));
          col = mix(col, ${glsl(light.haze)}, mix(0.92, 0.22, smoothstep(0.0, 0.7, vAt.y)));
          gl_FragColor = vec4(col, inside * smoothstep(0.02, 0.2, vAt.y));
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11; // straight after the sky
  }

  aim(me: { x: number; y: number; z: number }): void {
    const DRAWN = 11500;
    const [dx, dy] = [this.at[0] - me.x, this.at[1] - me.y];
    const away = Math.hypot(dx, dy);
    // The curve of the earth hides its foot; the air bends light a little way back over it.
    const drop = away ** 2 / (2 * 6371000 * 1.16);
    const scale = DRAWN / away;
    this.mesh.position.set(dx * scale, (-drop - me.z) * scale, -dy * scale);
    this.mesh.scale.set(34000 * scale, this.tall * scale, 1);
    this.mesh.rotation.y = Math.atan2(-dx, dy);
  }
}
