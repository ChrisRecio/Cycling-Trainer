import type { Course } from '../../shared/course';
import { fbm, noise, smoothstep } from './noise';
import type { RunMap } from './runs';

const CELL = 120;
const REACH = 240; // metres from the road that follow its exact height
const COARSE = 700;
const LATTICE = 90;
const FAR = 5000;
const SHORE = 32;
const SQUARE = 64; // metres; more than SHORE, and than the 32 m a lake takes to reach its full depth

export interface GroundPoint {
  height: number;
  roadDistance: number;
  /** Height of the road surface, where one is near. */
  roadHeight: number;
  lake?: Lake;
}

/**
 * Measured land on the course's own metre grid, from tools/courses/fetch_terrain.py. `trees` and `bare`
 * are how much of each square is wooded, or is open rock and lava, 0 to 255.
 */
export interface HeightModel {
  x: number; y: number; step: number; width: number; height: number;
  decimetres: Int16Array; trees?: Uint8Array; bare?: Uint8Array;
}

export interface Lake {
  level: number; rings: [number, number][][]; box: [number, number, number, number];
  /** Shore pieces by the squares they come near, and by the rows they cross. Each is ax, ay, bx, by. */
  near: Map<number, number[][]>; rows: Map<number, number[][]>;
}

/**
 * Land around the course. It meets the road at the road's real elevation, follows the
 * real hills and lakes farther out, or invented hills when a course has no height model.
 */
export class Ground {
  private readonly cells = new Map<number, number[]>();
  private readonly lattice = new Map<number, [number, number]>();
  private readonly coarse = new Map<number, [number, number, number][]>();

  readonly lakes: Lake[] = [];
  /** Ski runs cut through the woods. */
  runs: RunMap | null = null;
  /** Spots kept clear, by the squares they touch. */
  private readonly sites = new Map<number, [x: number, y: number, reach: number][]>();
  private readonly lakesNear = new Map<number, Lake[]>();

  constructor(private readonly course: Course, private readonly model: HeightModel | null = null) {
    for (let i = 0; i < course.n - 1; i++) if (!course.gapAt(i)) push(this.cells, key(course.x[i], course.y[i], CELL), i);
    const every = Math.max(1, Math.round(60 / course.step));
    for (let i = 0; i < course.n; i += every) {
      push(this.coarse, key(course.x[i], course.y[i], COARSE), [course.x[i], course.y[i], course.z[i]]);
    }
    if (model) for (const l of course.file.lakes ?? []) this.addLake(l.rings);
  }

  /** A lake lies at the lowest measured height around its shore, and below any road beside it. */
  private addLake(lonLat: [number, number][][]): void {
    const rings = lonLat.map((ring) => ring.map(([lon, lat]) => this.course.fromLonLat(lon, lat)));
    const xs = rings[0].map((p) => p[0]);
    const ys = rings[0].map((p) => p[1]);
    const heights = rings[0].map(([x, y]) => this.measured(x, y)).sort((a, b) => a - b);
    let level = heights[Math.floor(heights.length * 0.15)];
    for (let k = 0; k < rings[0].length; k++) {
      const p = this.nearRoad(...rings[0][k]);
      if (p.d < 30) level = Math.min(level, p.z - 1.1);
    }
    // A great lake has thousands of shore pieces, and every spot of ground asks about them.
    const near: Lake['near'] = new Map();
    const rows: Lake['rows'] = new Map();
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, ay] = ring[j];
        const [bx, by] = ring[i];
        const edge = [ax, ay, bx, by];
        const low = Math.min(ay, by);
        const high = Math.max(ay, by);
        for (let r = Math.floor(low / SQUARE); r <= Math.floor(high / SQUARE); r++) push(rows, r, edge);
        const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / SQUARE) || 1;
        const seen = new Set<number>();
        for (let s = 0; s <= steps; s++) {
          const cx = Math.floor((ax + ((bx - ax) * s) / steps) / SQUARE);
          const cy = Math.floor((ay + ((by - ay) * s) / steps) / SQUARE);
          for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) seen.add(a * 100003 + b);
        }
        for (const k of seen) push(near, k, edge);
      }
    }
    const lake: Lake = { level, rings, near, rows,
      box: [Math.min(...xs) - SHORE, Math.min(...ys) - SHORE, Math.max(...xs) + SHORE, Math.max(...ys) + SHORE] };
    this.lakes.push(lake);
    const cell = (v: number) => Math.floor(v / COARSE);
    for (let a = cell(lake.box[0]); a <= cell(lake.box[2]); a++) for (let b = cell(lake.box[1]); b <= cell(lake.box[3]); b++) push(this.lakesNear, a * 100003 + b, lake);
  }

  private nearRoad(x: number, y: number): { d: number; z: number } {
    const { course } = this;
    let d = Infinity;
    let z = Infinity;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) {
      for (const i of this.cells.get(a * 100003 + b) ?? []) {
        const e = Math.hypot(course.x[i] - x, course.y[i] - y);
        d = Math.min(d, e);
        if (e < 40) z = Math.min(z, course.z[i]);
      }
    }
    return { d, z };
  }

  /** Smooth height from the model, held at its edge beyond it. */
  private measured(x: number, y: number): number {
    const m = this.model!;
    const gx = Math.min(m.width - 3.001, Math.max(1, (x - m.x) / m.step));
    const gy = Math.min(m.height - 3.001, Math.max(1, (y - m.y) / m.step));
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const u = weights(gx - i);
    const v = weights(gy - j);
    let sum = 0;
    for (let b = 0; b < 4; b++) {
      for (let a = 0; a < 4; a++) sum += m.decimetres[(j + b - 1) * m.width + i + a - 1] * u[a] * v[b];
    }
    return sum / 10;
  }

  /** Distance inside (negative) or outside (positive) a lake's shore, exact to SHORE metres and capped beyond. */
  private shore(l: Lake, x: number, y: number): number {
    let inside = false;
    let best = SQUARE * SQUARE;
    for (const [ax, ay, bx, by] of l.rows.get(Math.floor(y / SQUARE)) ?? []) {
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    for (const [ax, ay, bx, by] of l.near.get(key(x, y, SQUARE)) ?? []) {
      const dx = bx - ax;
      const dy = by - ay;
      const f = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, (x - ax - f * dx) ** 2 + (y - ay - f * dy) ** 2);
    }
    return (inside ? -1 : 1) * Math.sqrt(best);
  }

  sample(x: number, y: number, sink = 0): GroundPoint {
    const { course } = this;
    let near = Infinity;
    let wSum = 0;
    let zSum = 0;
    let lowest = Infinity; // of the roads passing right here, as at a junction
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let a = cx - 2; a <= cx + 2; a++) {
      for (let b = cy - 2; b <= cy + 2; b++) {
        const list = this.cells.get(a * 100003 + b);
        if (!list) continue;
        for (const i of list) {
          const dx = course.x[i + 1] - course.x[i];
          const dy = course.y[i + 1] - course.y[i];
          const len2 = dx * dx + dy * dy || 1;
          const f = Math.min(1, Math.max(0, ((x - course.x[i]) * dx + (y - course.y[i]) * dy) / len2));
          const ex = x - course.x[i] - f * dx;
          const ey = y - course.y[i] - f * dy;
          const d2 = ex * ex + ey * ey;
          if (d2 < near) near = d2;
          const w = 1 / ((d2 + 1) * (d2 + 1));
          wSum += w;
          const z = course.z[i] + f * (course.z[i + 1] - course.z[i]);
          zSum += w * z;
          if (d2 < 49) lowest = Math.min(lowest, z);
        }
      }
    }
    const d = Math.sqrt(near) < 150 ? Math.sqrt(near) : this.farDistance(x, y, Math.sqrt(near));
    const far = smoothstep(22, REACH - 10, d);
    let height = 0;
    if (far < 1) height += (1 - far) * (zSum / wSum);
    if (far > 0) height += far * this.regional(x, y);
    height += this.model ? (fbm(x / 70, y / 70, 3) - 0.5) * 5 * smoothstep(12, 90, d) : this.hills(x, y, d);
    let lake: Lake | undefined;
    for (const l of this.lakesNear.get(key(x, y, COARSE)) ?? []) {
      if (x < l.box[0] || x > l.box[2] || y < l.box[1] || y > l.box[3]) continue;
      const s = this.shore(l, x, y);
      if (s > SHORE) continue;
      if (s < 0) { height = l.level - 0.25 - Math.min(5, -s * 0.16); lake = l; } else {
        // A bank that climbs from the water to whatever is there already.
        const bank = l.level - 0.25 + s * 0.22;
        height = bank + (Math.max(height, l.level + 0.5) - bank) * smoothstep(2, SHORE, s);
      }
    }
    if (d < 24) height -= (0.35 + sink) * (1 - smoothstep(12, 24, d));
    return { height: Math.min(height, lowest - 0.2 - sink), roadDistance: d, roadHeight: wSum > 0 ? zSum / wSum : -1e4, lake };
  }

  /** Quick test for the road passing within about `reach` metres, up to two cells. */
  roadside(x: number, y: number, reach: number): boolean {
    const span = Math.ceil(reach / CELL);
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let a = cx - span; a <= cx + span; a++) for (let b = cy - span; b <= cy
      + span; b++) if (this.cells.has(a * 100003 + b)) return true;
    return false;
  }

  /** Distance to the road beyond the detailed search, blended so the land has no steps. */
  private farDistance(x: number, y: number, near: number): number {
    const k = smoothstep(150, REACH, near);
    const wide = this.wide(x, y).distance;
    return k < 1 ? near * (1 - k) + wide * k : wide;
  }

  /** The course's own height, blurred over a wide area. */
  private regional(x: number, y: number): number { return this.model ? this.measured(x, y) : this.wide(x, y).height; }

  /** Slow-changing values, worked out on a lattice once and smoothly joined up. */
  private wide(x: number, y: number): { distance: number; height: number } {
    const gx = x / LATTICE;
    const gy = y / LATTICE;
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const a = this.node(i, j);
    const b = this.node(i + 1, j);
    const c = this.node(i, j + 1);
    const d = this.node(i + 1, j + 1);
    const u = smoothstep(0, 1, gx - i);
    const v = smoothstep(0, 1, gy - j);
    const mix = (n: 0 | 1) => (a[n] * (1 - u) + b[n] * u) * (1 - v) + (c[n] * (1 - u) + d[n] * u) * v;
    return { distance: mix(0), height: mix(1) };
  }

  /** Distance to the road and the height around it. The height is left at 0 where the land is measured. */
  private node(i: number, j: number): [number, number] {
    const id = i * 1000003 + j;
    const have = this.lattice.get(id);
    if (have) return have;
    const x = i * LATTICE;
    const y = j * LATTICE;
    const cx = Math.floor(x / COARSE);
    const cy = Math.floor(y / COARSE);
    if (this.model) {
      // Only the distance is needed, so the search widens ring by ring until nothing farther out can be nearer.
      const inner = Math.min(x - cx * COARSE, (cx + 1) * COARSE - x, y - cy * COARSE, (cy + 1) * COARSE - y);
      let near = FAR * FAR;
      for (let r = 0; r <= 9 && (r === 0 || (inner + (r - 1) * COARSE) ** 2 < near); r++) {
        for (let a = cx - r; a <= cx + r; a++) {
          for (let b = cy - r; b <= cy + r; b += Math.abs(a - cx) === r ? 1 : 2 * r) {
            for (const [px, py] of this.coarse.get(a * 100003 + b) ?? []) near = Math.min(near, (x - px) ** 2 + (y - py) ** 2);
          }
        }
      }
      const made: [number, number] = [Math.sqrt(near), 0];
      this.lattice.set(id, made);
      return made;
    }
    let best = FAR;
    let wSum = 0;
    let zSum = 0;
    for (let a = cx - 9; a <= cx + 9; a++) {
      for (let b = cy - 9; b <= cy + 9; b++) {
        for (const [px, py, pz] of this.coarse.get(a * 100003 + b) ?? []) {
          const d2 = (x - px) ** 2 + (y - py) ** 2;
          best = Math.min(best, Math.sqrt(d2));
          const q = d2 + 90000;
          const w = 1 / (q * Math.sqrt(q));
          wSum += w;
          zSum += w * pz;
        }
      }
    }
    const made: [number, number] = [best, wSum > 0 ? zSum / wSum : (this.course.minZ + this.course.maxZ) / 2];
    this.lattice.set(id, made);
    return made;
  }

  private hills(x: number, y: number, d: number): number {
    const dist = Math.min(d, 2 * COARSE);
    const rolling = (fbm(x / 260, y / 260, 3) - 0.42) * 34 * smoothstep(24, 260, dist);
    const ridge = 1 - Math.abs(2 * fbm(x / 1500 + 40, y / 1500, 3) - 1);
    return rolling + ridge ** 3 * 210 * smoothstep(180, 2 * COARSE, dist)
      + this.mountains(x, y) * smoothstep(1100, 3600, d);
  }

  /** Peaks on the skyline, well away from any road on the course. */
  private mountains(x: number, y: number): number {
    const crest = 1 - Math.abs(2 * fbm(x / 3300 + 11, y / 3300 + 4, 5) - 1);
    return crest ** 2.2 * 720 + (fbm(x / 420, y / 420 + 9, 3) - 0.5) * 60;
  }

  /** Share of a spot that a satellite layer marks, 0 to 1, broken up so its square cells do not show. */
  private marked(layer: Uint8Array, x: number, y: number): number {
    const m = this.model!;
    const gx = Math.min(m.width - 1.001, Math.max(0, (x - m.x) / m.step));
    const gy = Math.min(m.height - 1.001, Math.max(0, (y - m.y) / m.step));
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const u = gx - i;
    const v = gy - j;
    const a = j * m.width + i;
    const share = ((layer[a] * (1 - u) + layer[a + 1] * u) * (1 - v)
      + (layer[a + m.width] * (1 - u) + layer[a + m.width + 1] * u) * v) / 255;
    if (share < 0.02 || share > 0.98) return Math.round(share);
    const rough = noise(x / 90 + 5, y / 90) * 0.6 + noise(x / 24, y / 24 + 3) * 0.4 - 0.5;
    return smoothstep(0.28, 0.6, share + rough * 0.5);
  }

  /** How likely a tree stands alone in the open here, 0 to 1: none on lava or above the treeline. */
  lone(x: number, y: number): number {
    const m = this.model;
    if (!m?.trees) return 1;
    const i = Math.min(m.width - 1, Math.max(0, Math.round((x - m.x) / m.step)));
    const j = Math.min(m.height - 1, Math.max(0, Math.round((y - m.y) / m.step)));
    return m.trees[j * m.width + i] ? 1 : 0.12;
  }

  /** 0 = covered ground, 1 = open rock or lava. */
  bare(x: number, y: number): number { return this.model?.bare ? this.marked(this.model.bare, x, y) : 0; }

  /** Keeps trees and houses off a spot where a landmark stands. */
  clear([x, y]: [number, number], reach: number): void {
    const cell = (v: number) => Math.floor(v / CELL);
    for (let a = cell(x - reach); a <= cell(x + reach); a++) for (let b = cell(y - reach); b <= cell(y + reach); b++) push(this.sites,
      a * 100003 + b, [x, y, reach]);
  }

  /** Whether a landmark stands here. */
  taken(x: number, y: number): boolean {
    for (const [sx, sy, r] of this.sites.get(key(x, y, CELL)) ?? []) if ((x - sx) ** 2 + (y - sy) ** 2 < r * r) return true;
    return false;
  }

  /** Whether the land is kept open here, for a landmark or a ski run. */
  open(x: number, y: number): boolean { return (this.runs?.at(x, y) ?? 0) > 0.4 || this.taken(x, y); }

  /** 0 = open land, 1 = dense forest: the real woods where they are known, or else clearings by the road and wooded hills. */
  forest(x: number, y: number, roadDistance: number): number {
    if (this.taken(x, y)) return 0;
    if (this.runs) return this.wooded(x, y, roadDistance) * (1 - this.runs.at(x, y));
    return this.wooded(x, y, roadDistance);
  }

  private wooded(x: number, y: number, roadDistance: number): number {
    if (this.model?.trees) return this.marked(this.model.trees, x, y);
    const wild = smoothstep(70, 330, roadDistance + 120 * (noise(x / 150, y / 150 + 21) - 0.5));
    return wild + (1 - wild) * smoothstep(0.31, 0.5, noise(x / 330 + 5, y / 330) * 0.7 + noise(x / 90, y / 90 + 3) * 0.3);
  }

  /** Forest as it is planted: it stands back from the road. */
  woods(x: number, y: number, roadDistance: number): number {
    return this.forest(x, y, roadDistance) * smoothstep(7, 17, roadDistance);
  }
}

/** Cubic B-spline weights: smooth slopes from a coarse grid. */
function weights(t: number): [number, number, number, number] {
  const s = 1 - t;
  return [s ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (3 * s ** 3 - 6 * s * s + 4) / 6, t ** 3 / 6];
}

function key(x: number, y: number, size: number): number {
  return Math.floor(x / size) * 100003 + Math.floor(y / size);
}

function push<T>(map: Map<number, T[]>, k: number, v: T): void {
  const list = map.get(k);
  if (list) list.push(v); else map.set(k, [v]);
}
