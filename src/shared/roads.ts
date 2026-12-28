import { Course, evenly, haversine, rounded, wrapAngle, type CourseFile, type CourseMarker, type Line, type RoadPoint } from './course';
import { findSegments, type Segment } from './segments';

/** Roads that meet at junctions, and the trail a ride makes over them. */

/** One of the roads between two junctions. Its samples are `first` to `last` of the whole network's. */
export interface RoadEdge {
  id: string;
  from: number;
  to: number;
  first: number;
  last: number;
  length: number;
  spacing: number;
  roads: CourseMarker[];
}

/** A stretch of one road as it was ridden, in metres along that road. `from` is more than `to` when it was ridden against its direction. */
export type Stretch = [road: string, from: number, to: number];

/** A way out of a junction. */
export interface Way {
  edge: number;
  /** Which way along the road: 1 from its first junction, -1 from its last. */
  dir: 1 | -1;
  /** Radians to turn from the way you arrive, positive to the left. */
  angle: number;
  side: 'left' | 'straight' | 'right';
  name: string;
  /** The nearest place that this is the shortest way to, if there is one. */
  towards?: string;
  /** Metres to the next junction, and metres climbed on the way there. */
  length: number;
  climb: number;
  deadEnd: boolean;
}

const NOMINAL = 15; // metres between samples as the drawing code counts them; real spacing differs by a little
const AHEAD_MIN = 5000; // metres of road that are always laid out in front of you
const AHEAD = 8000;
const STRAIGHT = 0.6; // radians
const TURN_ROOM = 15; // metres to swing round in
const BRAKE_G = 2.5;
const CORNER = 8; // m/s, a careful speed for a right-angled turn

/** The network as one course, one road after the other with a gap between them. The world is drawn from it. */
export class Roads extends Course {
  declare readonly edges: RoadEdge[];
  private declare edgeOf: Uint16Array;
  private readonly waysOut = new Map<string, Way[]>();
  private toPlaces: { name: string; metres: number[] }[] | null = null;
  private readonly found = new Map<string, Segment[]>();

  constructor(file: CourseFile) {
    super(file, (c) => {
      const net = file.network!;
      const { points } = file;
      const edgeOf = new Uint16Array(points.length);
      let first = 0;
      const edges = net.edges.map(({ id, from, to, n, roads }, k): RoadEdge => {
        const last = first + n - 1;
        let length = 0;
        for (let i = first; i < last; i++) length += haversine(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
        edgeOf.fill(k, first, last + 1);
        const edge = { id, from, to, first, last, length, spacing: length / (n - 1), roads };
        first = last + 1;
        return edge;
      });
      Object.assign(c, { edges, edgeOf });
      const xy = points.map(([lon, lat]) => c.fromLonLat(lon, lat));
      const n = points.length;
      return { x: Float64Array.from(xy, (p) => p[0]), y: Float64Array.from(xy, (p) => p[1]), z: Float64Array.from(points, (p) => p[2]), n,
        step: NOMINAL, length: (n - 1) * NOMINAL };
    });
  }

  override get endless(): boolean { return true; }

  override road(i: number): readonly [number, number] {
    const e = this.edges[this.edgeOf[i]];
    return [e.first, e.last];
  }

  /** All the roads together, metres. */
  get total(): number { return this.edges.reduce((sum, e) => sum + e.length, 0); }

  /** Where a spot `s` metres along a road lies in the network's own count. */
  distanceOn(edge: number, s: number): number {
    const e = this.edges[edge];
    return (e.first + s / e.spacing) * NOMINAL;
  }

  /** The roads that leave a junction, by the end of theirs that touches it. */
  arms(junction: number): { edge: number; dir: 1 | -1 }[] {
    return this.edges.flatMap((e, edge) => [
      ...(e.from === junction ? [{ edge, dir: 1 as const }] : []), ...(e.to === junction ? [{ edge, dir: -1 as const }] : [])]);
  }

  /** Direction of a road as it leaves its junction, radians counter-clockwise from east. */
  leaving(edge: number, dir: 1 | -1): number {
    const e = this.edges[edge];
    const at = dir > 0 ? e.first : e.last;
    const out = at + dir * Math.min(2, e.last - e.first);
    return Math.atan2(this.y[out] - this.y[at], this.x[out] - this.x[at]);
  }

  /** The place of a junction. */
  junction(j: number): RoadPoint {
    const [{ edge, dir }] = this.arms(j);
    const i = dir > 0 ? this.edges[edge].first : this.edges[edge].last;
    return { x: this.x[i], y: this.y[i], z: this.z[i] };
  }

  /** The name of a road where it leaves a junction. */
  nameOf(edge: number, dir: 1 | -1): string {
    const { roads } = this.edges[edge];
    return (dir > 0 ? roads[0] : roads[roads.length - 1])?.name ?? 'Road';
  }

  /** The ways on when a road ridden in this direction reaches its junction, from left to right. None at a dead end. */
  ways(edge: number, dir: 1 | -1): Way[] {
    const key = `${edge}/${dir}`;
    let ways = this.waysOut.get(key);
    if (!ways) {
      const e = this.edges[edge];
      const arriving = this.leaving(edge, dir > 0 ? -1 : 1) + Math.PI;
      ways = this.arms(dir > 0 ? e.to : e.from).filter((a) => a.edge !== edge || a.dir === dir)
        .map((a) => this.way(a.edge, a.dir, wrapAngle(this.leaving(a.edge, a.dir) - arriving))).sort((a, b) => b.angle - a.angle);
      this.waysOut.set(key, ways);
    }
    return ways;
  }

  /** The nearest place to start from that lies this way, as a road sign would name it. */
  private towards(edge: number, dir: 1 | -1): string | undefined {
    this.toPlaces ??= this.file.network!.starts.map(({ name, junction }) => ({ name, metres: this.distancesTo(junction) }));
    const e = this.edges[edge];
    const [here, next] = dir > 0 ? [e.from, e.to] : [e.to, e.from];
    return this.toPlaces.filter(({ metres }) => metres[here] > 0 && Math.abs(metres[next] + e.length - metres[here]) < 1)
      .sort((a, b) => a.metres[here] - b.metres[here])[0]?.name;
  }

  /** Metres by road from every junction to this one. */
  private distancesTo(junction: number): number[] {
    const metres = this.file.network!.junctions.map((_, j) => (j === junction ? 0 : Infinity));
    for (let changed = true; changed;) {
      changed = false;
      for (const { from, to, length } of this.edges) {
        for (const [a, b] of [[from, to], [to, from]]) if (metres[a] + length < metres[b]) { metres[b] = metres[a]
          + length; changed = true; }
      }
    }
    return metres;
  }

  way(edge: number, dir: 1 | -1, angle = 0): Way {
    const e = this.edges[edge];
    let climb = 0;
    for (let i = e.first; i < e.last; i++) climb += Math.max(0, dir * (this.z[i + 1] - this.z[i]));
    return {
      edge, dir, angle, side: Math.abs(angle) < STRAIGHT ? 'straight' : angle > 0 ? 'left' : 'right',
      name: this.nameOf(edge, dir), towards: this.towards(edge, dir), length: e.length, climb,
        deadEnd: this.arms(dir > 0 ? e.to : e.from).length === 1,
    };
  }

  /** One road ridden in one direction, as a course of its own. */
  alone(edge: number, dir: 1 | -1): Course {
    const e = this.edges[edge];
    const points = this.file.points.slice(e.first, e.last + 1);
    return new Course({ ...this.file, network: undefined, points: dir > 0 ? points : points.reverse(), roads: along(e, dir) });
  }

  /** Climbs and sprints on one road ridden in one direction, by metres ridden along it. */
  segmentsOn(edge: number, dir: 1 | -1): Segment[] {
    const e = this.edges[edge];
    const key = `${e.id}:${dir > 0 ? 'out' : 'back'}`;
    let list = this.found.get(key);
    if (!list) {
      list = findSegments(this.alone(edge, dir)).map((s) => ({ ...s, id: `${key}:${s.id}` }));
      this.found.set(key, list);
    }
    return list;
  }

  override ownSegments(): Segment[] { return this.edges.flatMap((_, k) => [...this.segmentsOn(k, 1), ...this.segmentsOn(k, -1)]); }
}

/** A road's names in the order you meet them. */
function along(e: RoadEdge, dir: 1 | -1): CourseMarker[] {
  if (dir > 0) return e.roads;
  return e.roads.map((r, i) => ({ name: r.name, d: Math.max(0, e.length - (e.roads[i + 1]?.d ?? e.length)) })).reverse();
}

interface Leg { edge: number; from: number; to: number }
const dirOf = (l: Leg): 1 | -1 => (l.to > l.from ? 1 : -1);

/** The legs as one line of road, and the distance at which each leg ends. */
function unroll(roads: Roads, legs: Leg[]): { line: Line; at: Float64Array; ends: number[] } {
  const x: number[] = [], y: number[] = [], z: number[] = [], at: number[] = [], ends: number[] = [];
  let d = 0;
  for (const leg of legs) {
    const e = roads.edges[leg.edge];
    const dir = dirOf(leg);
    const put = (s: number) => {
      const i = Math.min(e.last - 1, e.first + Math.floor(s / e.spacing));
      const f = s / e.spacing - (i - e.first);
      const along_ = d + Math.abs(s - leg.from);
      if (at.length && along_ - at[at.length - 1] < 0.01) return;
      x.push(roads.x[i] + f * (roads.x[i + 1] - roads.x[i]));
      y.push(roads.y[i] + f * (roads.y[i + 1] - roads.y[i]));
      z.push(roads.z[i] + f * (roads.z[i + 1] - roads.z[i]));
      at.push(along_);
    };
    put(leg.from);
    const a = leg.from / e.spacing;
    const b = leg.to / e.spacing;
    if (dir > 0) for (let k = Math.floor(a) + 1; k < b; k++) put(k * e.spacing);
    else for (let k = Math.ceil(a) - 1; k > b; k--) put(k * e.spacing);
    put(leg.to);
    d += Math.abs(leg.to - leg.from);
    ends.push(d);
  }
  return { line: { x: Float64Array.from(x), y: Float64Array.from(y), z: Float64Array.from(z), n: x.length },
    at: Float64Array.from(at), ends };
}

const trace = ({ line, at }: ReturnType<typeof unroll>) => {
  const n = Math.max(2, Math.floor(at[at.length - 1] / NOMINAL) + 1);
  return { ...evenly(line, at, n, NOMINAL), step: NOMINAL, length: (n - 1) * NOMINAL };
};

/**
 * The road one ride takes: what is behind you, and the way ahead as chosen so far. Distance on it only grows,
 * also after turning around. Where nothing was chosen it goes straight on, and back at a dead end.
 */
export class Trail extends Course {
  private legs: Leg[];
  private unrolled: ReturnType<typeof unroll>;

  constructor(readonly roads: Roads, route: Stretch[]) {
    const legs = route.map(([id, from, to]): Leg => {
      const edge = roads.edges.findIndex((e) => e.id === id);
      if (edge < 0) throw new Error(`This version has no road called ${id}.`);
      const { length } = roads.edges[edge];
      return { edge, from: Math.min(from, length), to: Math.min(to, length) };
    });
    const unrolled = unroll(roads, legs);
    super(roads.file, () => trace(unrolled));
    this.legs = legs;
    this.unrolled = unrolled;
  }

  /** Sets off from a junction along one of its roads. */
  static from(roads: Roads, { edge, dir }: { edge: number; dir: 1 | -1 }): Trail {
    const e = roads.edges[edge];
    return new Trail(roads, [[e.id, dir > 0 ? 0 : e.length, dir > 0 ? e.length : 0]]);
  }

  override get endless(): boolean { return true; }

  /** The road as drawn, so riders stay on it and corners are rounded where roads meet. */
  override crossing(d: number): RoadPoint & { nx: number; ny: number } {
    const { line, at } = this.unrolled;
    const find = (x: number) => {
      let lo = 0;
      let hi = line.n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (at[mid] <= x) lo = mid; else hi = mid; }
      return lo;
    };
    return rounded(line, Math.max(0, d), (i) => at[i], find, 0, line.n - 1);
  }

  private relay(): void {
    this.unrolled = unroll(this.roads, this.legs);
    this.lay(trace(this.unrolled));
  }

  private legAt(d: number): number {
    const i = this.unrolled.ends.findIndex((end) => end > d);
    return i < 0 ? this.legs.length - 1 : i;
  }

  private onward({ edge, dir }: { edge: number; dir: 1 | -1 }): Leg {
    const { length } = this.roads.edges[edge];
    return dir > 0 ? { edge, from: 0, to: length } : { edge, from: length, to: 0 };
  }

  /** Lays out more road when little is left ahead of `d`, always as far as the next choice. True when it did. */
  grow(d: number): boolean {
    let end = this.unrolled.ends.at(-1)!;
    if (end - d >= AHEAD_MIN && this.ahead(d)) return false;
    while (end - d < AHEAD) end += this.extend();
    this.relay();
    while (!this.ahead(d)) {
      this.extend();
      this.relay();
    }
    return true;
  }

  /** Adds the road straight on after the last one, or back along it at a dead end. Returns its length. */
  private extend(): number {
    const last = this.legs.at(-1)!;
    const dir = dirOf(last);
    const ways = this.roads.ways(last.edge, dir);
    const next = ways.length ? ways.reduce((a, b) => (Math.abs(b.angle) < Math.abs(a.angle) ? b : a))
      : { edge: last.edge, dir: -dir as 1 | -1 };
    const leg = this.onward(next);
    this.legs.push(leg);
    return Math.abs(leg.to - leg.from);
  }

  /** The next junction where there is a choice, with the ways on from left to right and the one to be taken. */
  ahead(d: number): { d: number; leg: number; ways: Way[]; picked: number } | null {
    for (let i = this.legAt(d); i < this.legs.length - 1; i++) {
      const ways = this.roads.ways(this.legs[i].edge, dirOf(this.legs[i]));
      const next = this.legs[i + 1];
      if (ways.length < 2) continue;
      const picked = ways.findIndex((w) => w.edge === next.edge && w.dir === dirOf(next));
      if (picked >= 0) return { d: this.unrolled.ends[i], leg: i, ways, picked };
    }
    return null;
  }

  /** Takes another way at the end of a leg. */
  take(leg: number, way: Way, d: number): void {
    this.legs = [...this.legs.slice(0, leg + 1), this.onward(way)];
    this.relay();
    this.grow(d);
  }

  /** Turns back a few metres after `d`. False where a junction is too close. */
  turnBack(d: number): boolean {
    const i = this.legAt(d);
    const leg = this.legs[i];
    const dir = dirOf(leg);
    const end = this.unrolled.ends[i];
    const start = i ? this.unrolled.ends[i - 1] : 0;
    if (d - start < TURN_ROOM || end - d < 3 * TURN_ROOM) return false;
    const place = leg.to - dir * (end - d - TURN_ROOM);
    const { length } = this.roads.edges[leg.edge];
    this.legs = [...this.legs.slice(0, i), { ...leg, to: place }, { edge: leg.edge, from: place, to: dir > 0 ? 0 : length }];
    this.relay();
    this.grow(d);
    return true;
  }

  /** How close to a junction the choice is final, so there is time to slow down for the corner. */
  static decideBefore(speed: number): number { return Math.max(35, (speed ** 2 - CORNER ** 2) / (2 * BRAKE_G) + 15); }

  /** The trail as it is now, for riders who stay on it when you go another way. */
  copy(): Trail { return new Trail(this.roads, this.route()); }

  /** Whether both trails follow the same road all the way to `d`. */
  sharedTo(other: Trail, d: number): boolean {
    for (let i = 0; i < Math.min(this.legs.length, other.legs.length); i++) {
      const a = this.legs[i];
      const b = other.legs[i];
      if (a.edge !== b.edge || dirOf(a) !== dirOf(b) || Math.abs(a.from - b.from) > 1) return false;
      if (d <= Math.min(this.unrolled.ends[i], other.unrolled.ends[i])) return true;
      if (Math.abs(a.to - b.to) > 1) return false;
    }
    return false;
  }

  /** The roads of this trail in order, up to the one at `d`. Just before a turn in the middle of a road, the way back is there too. */
  route(d = Infinity): Stretch[] {
    const cm = (v: number) => Math.round(v * 100) / 100;
    const i = this.legAt(d);
    const { edge, to } = this.legs[i];
    const turning = to > 0.01 && to < this.roads.edges[edge].length - 0.01;
    return this.legs.slice(0, i + (turning ? 2 : 1)).map((l) => [this.roads.edges[l.edge].id, cm(l.from), cm(l.to)]);
  }

  /** The junctions along this trail, for the elevation profile. */
  junctions(from: number, to: number): number[] {
    return this.unrolled.ends.filter((d, i) => d > from && d < to && this.roads.ways(this.legs[i].edge, dirOf(this.legs[i])).length > 1);
  }

  override roadName(d: number): string {
    const i = this.legAt(d);
    const leg = this.legs[i];
    const { roads } = this.roads.edges[leg.edge];
    const s = leg.to - dirOf(leg) * (this.unrolled.ends[i] - d);
    return (roads.findLast((r) => r.d <= s) ?? roads[0])?.name ?? '';
  }

  override ownSegments(): Segment[] {
    return this.legs.flatMap((leg, i) => {
      const dir = dirOf(leg);
      const { length } = this.roads.edges[leg.edge];
      const joined = dir > 0 ? leg.from : length - leg.from;
      const left = dir > 0 ? leg.to : length - leg.to;
      const off = (i ? this.unrolled.ends[i - 1] : 0) - joined;
      return this.roads.segmentsOn(leg.edge, dir).filter((s) => s.start >= joined && s.end <= left)
        .map((s) => ({ ...s, start: s.start + off, end: s.end + off }));
    });
  }
}

export const openCourse = (file: CourseFile): Course => (file.network ? new Roads(file) : new Course(file));

/** The course as one ride took it, which on connected roads is a different one each time. */
export const asRidden = (course: Course, ride: { route?: Stretch[] }): Course =>
  (course instanceof Roads && ride.route?.length ? new Trail(course, ride.route) : course);
