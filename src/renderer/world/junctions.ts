import type { RoadPoint } from '../../shared/course';
import type { Roads } from '../../shared/roads';
import { HALF, PROFILE } from './profile';

/** The paving where roads meet, and round the end of a road that goes nowhere. */

const CORNER = 4; // metres of kerb that curve round each corner, along both roads
const FARTHEST = 40;
const TURNING = 8; // metres from the end of a dead end at which its turning circle begins
const RINGS = 4;

/** A road where it leaves a junction. */
interface Arm {
  edge: number;
  dir: 1 | -1;
  angle: number;
  /** Metres from the middle of the junction where the road's own surface begins. */
  cut: number;
}

/** What is needed to draw one junction, in metres from its middle. */
export interface Paving {
  x: number;
  y: number;
  z: number;
  position: number[];
  uv: number[];
  lane: number[];
  surface: number[];
  verge: number[];
  rim: { x: number; y: number }[];
}

interface Spine extends RoadPoint { last: boolean }

const TURN = Math.PI * 2;

export class Junctions {
  private readonly arms: Arm[][];
  private readonly middles: RoadPoint[];
  private readonly spines: Spine[][] = [];

  constructor(private readonly roads: Roads) {
    this.middles = roads.file.network!.junctions.map((_, j) => roads.junction(j));
    this.arms = roads.file.network!.junctions.map((_, j) => {
      const arms = roads.arms(j).map((a): Arm => ({ ...a, angle: roads.leaving(a.edge, a.dir), cut: TURNING })).sort((a, b) =>
        a.angle - b.angle);
      if (arms.length < 2) return arms;
      // Each road starts beyond the place where its edges cross those of its neighbours.
      arms.forEach((a) => { a.cut = CORNER; });
      arms.forEach((a, i) => {
        const b = arms[(i + 1) % arms.length];
        const cross = Math.min(FARTHEST, Math.max(0, HALF / Math.tan(between(a, b) / 2)) + CORNER);
        a.cut = Math.max(a.cut, cross);
        b.cut = Math.max(b.cut, cross);
      });
      return arms;
    });
  }

  get count(): number { return this.arms.length; }

  /** The part of a road that is drawn as road, as distances on the whole network. */
  open(edge: number): [number, number] {
    const { from, to, length } = this.roads.edges[edge];
    const cut = (j: number, dir: 1 | -1) => this.arms[j].find((a) => a.edge === edge && a.dir === dir)!.cut;
    return [this.roads.distanceOn(edge, cut(from, 1)), this.roads.distanceOn(edge, length - cut(to, -1))];
  }

  /** The road's middle `s` metres out along an arm, with the way right of someone riding out. */
  private along({ edge, dir }: Arm, s: number) {
    const { length } = this.roads.edges[edge];
    const c = this.roads.crossing(this.roads.distanceOn(edge, dir > 0 ? s : length - s));
    return { ...c, nx: c.nx * dir, ny: c.ny * dir };
  }

  /** The middles of a junction's roads, every metre out to where they begin. */
  private spine(j: number): Spine[] {
    return this.spines[j] ??= this.arms[j].flatMap((a) =>
      Array.from({ length: Math.ceil(a.cut) + 1 }, (_, s) => ({ ...this.along(a, Math.min(s, a.cut)), last: s >= a.cut })));
  }

  /** Height of the tarmac near a junction. It follows the roads that meet there, the nearest most. */
  private near(j: number, x: number, y: number): { height: number; inside: boolean } {
    let sum = 0;
    let all = 0;
    let near = Infinity;
    let inside = false;
    for (const s of this.spine(j)) {
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      const w = 1 / (d2 + 0.3) ** 2;
      sum += w * s.z;
      all += w;
      if (d2 < near) { near = d2; inside = !s.last; }
    }
    return { height: sum / all - 0.035 * Math.min(1, near / HALF ** 2), inside: inside && near < 40 };
  }

  /** Height of the tarmac at a place inside a junction, or null anywhere else. */
  heightAt(x: number, y: number): number | null {
    for (let j = 0; j < this.count; j++) {
      const m = this.middles[j];
      if (Math.hypot(m.x - x, m.y - y) > FARTHEST) continue;
      const { height, inside } = this.near(j, x, y);
      if (inside) return height;
    }
    return null;
  }

  paving(j: number): Paving {
    const at = this.roads.junction(j);
    const arms = this.arms[j];
    const out: Paving = { ...at, position: [], uv: [], lane: [], surface: [], verge: [], rim: [] };
    // Once round the edge, anticlockwise: across the end of each road, then round the corner to the next.
    const rim: Spot[] = [];
    arms.forEach((a, i) => {
      const b = arms[(i + 1) % arms.length];
      const [end, next] = [this.along(a, a.cut), this.along(b, b.cut)];
      for (const p of PROFILE.slice(2, -2).reverse()) rim.push({ x: end.x + end.nx * p.o, y: end.y + end.ny * p.o, z: end.z + p.dz });
      const theta = between(a, b);
      const halfway = a.angle + theta / 2;
      const corner = arms.length < 2 ? roundEnd(at, end, next) : bend(at, end, next, halfway, theta);
      rim.push(...corner.slice(1, -1).map((p) => ({ x: p.x, y: p.y, z: p.z - 0.035 })));
      addShoulder(out, corner, halfway, theta);
    });
    out.rim = rim;
    fill(out, rim, (x, y) => this.near(j, x, y).height);
    return out;
  }
}

interface Spot { x: number; y: number; z: number }
/** A place on the edge of the tarmac, or on the middle of a road, and the way straight out from it. */
interface Edge extends Spot { nx: number; ny: number }

/** Adds a corner of a triangle and returns its number. */
function add(out: Paving, x: number, y: number, z: number, lane = 0, run = 0): number {
  const [u, v] = [x - out.x, y - out.y];
  out.position.push(u, z, -v);
  out.uv.push(lane === 0 ? u / 2.4 : lane / 2.4, lane === 0 ? v / 2.4 : run / 2.4);
  // No lines are painted here, so these stay between the ones the road material draws.
  if (lane === 0) out.lane.push(1.8 + 1.2 * Math.sin(u / 3.1), v, 0);
  else out.lane.push(lane, run, 0);
  return out.position.length / 3 - 1;
}

/** Where the corner leaves one road and meets the next. */
const ends = (end: Edge, next: Edge): [Spot, Spot] => [
  { x: end.x - end.nx * HALF, y: end.y - end.ny * HALF, z: end.z },
  { x: next.x + next.nx * HALF, y: next.y + next.ny * HALF, z: next.z },
];

/** The edge around the end of a road that stops. */
function roundEnd(at: { x: number; y: number }, end: Edge, next: Edge): Edge[] {
  const [p0, p2] = ends(end, next);
  const r = Math.hypot(p0.x - at.x, p0.y - at.y);
  const first = Math.atan2(p0.y - at.y, p0.x - at.x);
  const sweep = turned(Math.atan2(p2.y - at.y, p2.x - at.x) - first);
  return meet(end, next, Array.from({ length: 21 }, (_, k) => {
    const h = first + (sweep * k) / 20;
    return { x: at.x + r * Math.cos(h), y: at.y + r * Math.sin(h), z: end.z, nx: Math.cos(h), ny: Math.sin(h) };
  }));
}

/** The edge from one road round to the next, `theta` further on. */
function bend(at: { x: number; y: number }, end: Edge, next: Edge, halfway: number, theta: number): Edge[] {
  const [p0, p2] = ends(end, next);
  const reach = Math.min(FARTHEST, HALF / Math.sin(theta / 2));
  const c = { x: at.x + reach * Math.cos(halfway), y: at.y + reach * Math.sin(halfway) };
  return meet(end, next, Array.from({ length: 11 }, (_, k) => {
    const t = k / 10;
    const mix = (u: number, v: number, w: number) => (1 - t) ** 2 * u + 2 * t * (1 - t) * v + t * t * w;
    const dx = (1 - t) * (c.x - p0.x) + t * (p2.x - c.x);
    const dy = (1 - t) * (c.y - p0.y) + t * (p2.y - c.y);
    const run = Math.hypot(dx, dy) || 1;
    return { x: mix(p0.x, c.x, p2.x), y: mix(p0.y, c.y, p2.y), z: p0.z + (p2.z - p0.z) * t, nx: dy / run, ny: -dx / run };
  }));
}

/** Makes the ends of a corner face the same way as the roads' own edges. */
function meet(end: Edge, next: Edge, corner: Edge[]): Edge[] {
  Object.assign(corner[0], { nx: -end.nx, ny: -end.ny });
  Object.assign(corner[corner.length - 1], { nx: next.nx, ny: next.ny });
  return corner;
}

/** The road's sloping shoulder carries on round the corner. */
function addShoulder(out: Paving, corner: Edge[], halfway: number, theta: number): void {
  let run = 0;
  corner.forEach((p, k) => {
    if (k) run += Math.hypot(p.x - corner[k - 1].x, p.y - corner[k - 1].y);
    // In the wedge between two roads the shoulders meet halfway.
    const side = (x: number, y: number) => x * -Math.sin(halfway) + y * Math.cos(halfway);
    const middle = -side(p.x - out.x, p.y - out.y) / side(p.nx, p.ny);
    const room = theta < Math.PI && middle > 0 ? middle : Infinity;
    for (const { o } of PROFILE.slice(-3)) {
      const w = Math.min(o - HALF, room);
      add(out, p.x + p.nx * w, p.y + p.ny * w, p.z + shoulder(w), HALF + w, run);
    }
    const n = out.position.length / 3 - 3;
    if (k) for (const m of [0, 1]) out.verge.push(n - 3 + m, n + m + 1, n + m, n - 3 + m, n - 2 + m, n + m + 1);
  });
}

/** Lays the tarmac inside the edge, in rings around the middle. */
function fill(out: Paving, rim: Spot[], height: (x: number, y: number) => number): void {
  const n = rim.length;
  const middle = add(out, out.x, out.y, height(out.x, out.y));
  for (let r = 1; r <= RINGS; r++) {
    for (const p of rim) {
      const x = out.x + ((p.x - out.x) * r) / RINGS;
      const y = out.y + ((p.y - out.y) * r) / RINGS;
      add(out, x, y, r === RINGS ? p.z : height(x, y));
    }
  }
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    out.surface.push(middle, middle + 1 + k, middle + 1 + next);
    for (let r = 1; r < RINGS; r++) {
      const a = middle + 1 + (r - 1) * n;
      const b = a + n;
      out.surface.push(a + k, b + k, b + next, a + k, b + next, a + next);
    }
  }
}

/** Height of the shoulder `w` metres from the edge of the road. */
function shoulder(w: number): number {
  const i = PROFILE.findLastIndex((p, k) => k < PROFILE.length - 1 && p.o - HALF <= w);
  const [a, b] = [PROFILE[i], PROFILE[i + 1]];
  return a.dz + ((b.dz - a.dz) * (w + HALF - a.o)) / (b.o - a.o);
}

/** Whole turn from 0 to 2 pi, anticlockwise. */
const turned = (a: number) => ((a % TURN) + TURN) % TURN;
const between = (a: Arm, b: Arm) => turned(b.angle - a.angle) || TURN;
