import type { Segment } from './segments';

/** Course geometry: a road path in local metres with elevation, gradient and safe cornering speeds. */

export interface CourseMarker { name: string; d: number }

export type CourseKind = 'race' | 'flat' | 'rolling' | 'climb' | 'roads';

/** Roads that meet at junctions. The course's points hold one road after the other. */
export interface RoadNetwork {
  junctions: string[];
  /** `from` and `to` count in `junctions`; `n` is how many points the road has. */
  edges: { id: string; from: number; to: number; n: number; roads: CourseMarker[] }[];
  /** Where a ride can begin. */
  starts: { name: string; junction: number }[];
}

export interface CourseFile {
  id: string;
  name: string;
  location: string;
  laps: number;
  theme: string;
  /** Set on bundled courses only, which also have real land around them. */
  kind?: CourseKind;
  /** No houses or power lines beside the road. */
  wild?: boolean;
  attribution?: string;
  markers?: CourseMarker[];
  roads?: CourseMarker[];
  /** Shorelines as rings of [longitude, latitude]; the first ring is the outer one. */
  lakes?: { name?: string; rings: [number, number][][] }[];
  /** Set when you choose the way at each junction, instead of riding a fixed course. */
  network?: RoadNetwork;
  /** [longitude, latitude, elevation in metres] */
  points: [number, number, number][];
}

export interface RoadPoint {
  x: number; // metres east
  y: number; // metres north
  z: number; // metres above sea level
}

const EARTH_R = 6371008.8;
const RAD = Math.PI / 180;
const LATERAL_G = 4.5; // m/s², comfortable cornering
const BRAKE_G = 2.5; // m/s²

export function haversine(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const a = Math.sin(((lat2 - lat1) * RAD) / 2) ** 2
    + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * Corners are rounded with a bell-shaped average over this many metres. The average is worked out
 * exactly, not from a few samples, so a bend is drawn as a curve without kinks.
 */
const ROUNDED_OVER = 26;
const TURN = (2 * Math.PI) / ROUNDED_OVER;
/** Share of the bell left of `u` metres from its middle. */
const bellArea = (u: number) => 0.5 + u / ROUNDED_OVER + Math.sin(TURN * u) / (2 * Math.PI);
/** Integral of `u` times the bell. */
const bellMoment = (u: number) => (u * u / 2 + (u * Math.sin(TURN * u)) / TURN + Math.cos(TURN * u) / TURN ** 2) / ROUNDED_OVER;

/** A road as samples. `n` can be less than the arrays hold. */
export interface Line { x: Float64Array; y: Float64Array; z: Float64Array; n: number }

/** Samples `step` metres apart, over `length` metres. */
export interface Trace extends Line { step: number; length: number }

/**
 * A point on a line of road and which way right of it lies, with corners rounded. `at` is where a sample
 * lies along the line and `find` the piece of road at a distance, between the samples `lo` and `hi`.
 * `loop` is the length of a closed lap; any other road runs on straight past its ends.
 */
export function rounded(line: Line, d: number, at: (i: number) => number, find: (d: number) => number, lo: number, hi: number,
  loop = 0): RoadPoint & { nx: number; ny: number } {
  let x = 0, y = 0, z = 0, nx = 0, ny = 0;
  for (let u = -ROUNDED_OVER / 2; u < ROUNDED_OVER / 2 - 1e-6;) {
    // One straight piece at a time, from u to v.
    const here = loop ? (d + u + loop) % loop : d + u;
    const i = Math.max(lo, Math.min(hi - 1, find(here + 1e-8)));
    const from = at(i);
    const span = at(i + 1) - from || 1;
    const v = !loop && i === hi - 1 ? ROUNDED_OVER / 2 : Math.min(ROUNDED_OVER / 2, u + Math.max(1e-3, from + span - here));
    const area = bellArea(v) - bellArea(u);
    const along = (bellMoment(v) - bellMoment(u) + (here - u - from) * area) / span;
    const dx = line.x[i + 1] - line.x[i];
    const dy = line.y[i + 1] - line.y[i];
    const length = Math.hypot(dx, dy) || 1;
    x += line.x[i] * area + dx * along;
    y += line.y[i] * area + dy * along;
    z += line.z[i] * area + (line.z[i + 1] - line.z[i]) * along;
    nx += (dy / length) * area;
    ny -= (dx / length) * area;
    u = v;
  }
  return { x, y, z, nx, ny };
}

export class Course {
  n!: number;
  /** Distance of each sample along one lap, metres. Samples are evenly spaced. */
  step!: number;
  lapLength!: number;
  readonly isLoop: boolean;
  x!: Float64Array;
  y!: Float64Array;
  z!: Float64Array;
  /** Gradient at each sample as a fraction (0.05 = 5%). */
  grade!: Float64Array;
  /** Highest speed at each sample that still makes the coming corners, m/s. */
  safeSpeed!: Float64Array;
  /** The same for riding the course backwards. */
  private safeSpeedBack!: Float64Array;
  gainPerLap!: number;
  minZ!: number;
  maxZ!: number;
  private readonly lon0: number;
  private readonly lat0: number;
  private readonly mPerLon: number;
  private readonly mPerLat = RAD * EARTH_R;

  /** `trace` makes the samples when they are not simply the file's points, one after the other. */
  constructor(readonly file: CourseFile, trace?: (c: Course) => Trace) {
    const pts = file.points;
    if (pts.length < 2) throw new Error('A course needs at least two points.');
    [this.lon0, this.lat0] = pts[0];
    this.mPerLon = this.mPerLat * Math.cos(this.lat0 * RAD);
    this.lay(trace ? trace(this) : this.trace(pts));
    const last = this.n - 1;
    this.isLoop = !trace && Math.hypot(this.x[last] - this.x[0], this.y[last] - this.y[0]) < 60
      && Math.abs(this.z[last] - this.z[0]) < 5;
  }

  /** Evenly spaced samples along the file's points. */
  private trace(pts: CourseFile['points']): Trace {
    const cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      cum[i] = cum[i - 1] + haversine(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
    const length = cum[pts.length - 1];
    if (!(length > 100)) throw new Error('The course is too short to ride.');
    const n = Math.max(2, Math.round(length / 15) + 1);
    const step = length / (n - 1);
    const degrees = { x: Float64Array.from(pts, (p) => p[0]), y: Float64Array.from(pts, (p) => p[1]),
      z: Float64Array.from(pts, (p) => p[2]), n: pts.length };
    const line = evenly(degrees, cum, n, step);
    // Placed after the spacing: segment ids, and the times riders set on them, hang on the last digit.
    for (let i = 0; i < n; i++) [line.x[i], line.y[i]] = this.fromLonLat(line.x[i], line.y[i]);
    return { ...line, step, length };
  }

  /** Takes these samples as the road, and works out slopes and corner speeds. */
  protected lay({ step, length, ...line }: Trace): void {
    this.n = line.n;
    this.step = step;
    this.lapLength = length;
    this.x = line.x;
    this.y = line.y;
    this.z = line.z;
    this.grade = new Float64Array(this.n);
    let gain = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const [first, last] = this.road(i);
      const a = Math.max(first, i - 1);
      const b = Math.min(last, i + 1);
      this.grade[i] = (this.z[b] - this.z[a]) / ((b - a) * step);
      if (i > first) gain += Math.max(0, this.z[i] - this.z[i - 1]);
      lo = Math.min(lo, this.z[i]);
      hi = Math.max(hi, this.z[i]);
    }
    this.gainPerLap = gain;
    this.minZ = lo;
    this.maxZ = hi;
    [this.safeSpeed, this.safeSpeedBack] = this.computeSafeSpeed();
  }

  /** The first and last sample of the road that sample `i` is on. All of them, unless roads meet at junctions. */
  road(_i: number): readonly [number, number] { return [0, this.n - 1]; }

  /** Whether samples `i` and `i + 1` are the ends of different roads, with nothing between them. */
  gapAt(i: number): boolean { return this.road(i)[1] === i; }

  /** The piece of road at a lap distance, by its first sample. */
  private piece(lap: number): number {
    const i = Math.max(0, Math.min(this.n - 2, Math.floor(lap / this.step + 1e-9)));
    return i && this.gapAt(i) ? i - 1 : i;
  }

  /** The road goes on for as long as you ride, so there is no finish. */
  get endless(): boolean { return false; }

  /** Climbs and sprints that are not simply found along this course. */
  ownSegments(): Segment[] | null { return null; }

  /** Laps that can be ridden back to back; a point-to-point course has one. */
  get maxLaps(): number {
    return this.isLoop ? Math.max(1, this.file.laps) : 1;
  }

  /** A race is ridden in full unless you choose otherwise; anything else starts with one lap. */
  get usualLaps(): number {
    return this.file.kind === 'race' ? this.maxLaps : 1;
  }

  /** Lap distance for a total ride distance. */
  lapDistance(d: number): number {
    if (!this.isLoop) return Math.min(Math.max(d, 0), this.lapLength);
    const m = d % this.lapLength;
    return m < 0 ? m + this.lapLength : m;
  }

  private lerp(arr: Float64Array, d: number): number {
    const lap = this.lapDistance(d);
    const i = this.piece(lap);
    const s = lap / this.step;
    return arr[i] + (arr[i + 1] - arr[i]) * (s - i);
  }

  elevation(d: number): number { return this.lerp(this.z, d); }
  gradeAt(d: number): number { return this.lerp(this.grade, d); }
  safeSpeedAt(d: number, dir = 1): number { return this.lerp(dir > 0 ? this.safeSpeed : this.safeSpeedBack, d); }
  centre(d: number): RoadPoint {
    return { x: this.lerp(this.x, d), y: this.lerp(this.y, d), z: this.lerp(this.z, d) };
  }

  /** Metres climbed between two places, `from` before `to`. */
  climbing(from: number, to: number): number {
    let sum = 0;
    let z = this.elevation(from);
    for (let d = from; d < to;) {
      d = Math.min(to, d + this.step);
      const next = this.elevation(d === to ? to - 0.01 : d); // a lap's end wraps to its start
      sum += Math.max(0, next - z);
      z = next;
    }
    return sum;
  }

  /** Direction of travel of the road segment at `d`, radians counter-clockwise from east. */
  segmentHeading(d: number): number {
    const i = this.piece(this.lapDistance(d));
    return Math.atan2(this.y[i + 1] - this.y[i], this.x[i + 1] - this.x[i]);
  }

  /**
   * A point `offset` metres right of the centre line. Averaging over a short stretch
   * rounds sharp corners and turns a U-turn into a smooth swing across the road.
   */
  lane(d: number, offset: number): RoadPoint {
    const c = this.crossing(d);
    return { x: c.x + c.nx * offset, y: c.y + c.ny * offset, z: c.z };
  }

  /** The smoothed centre at `d`, and which way right of it lies. Use it for many points across one spot. */
  crossing(d: number): RoadPoint & { nx: number; ny: number } {
    const lap = this.lapDistance(d);
    const [lo, hi] = this.road(this.piece(lap));
    return rounded(this, lap, (i) => i * this.step, (at) => Math.floor(at / this.step), lo, hi, this.isLoop ? this.lapLength : 0);
  }

  fromLonLat(lon: number, lat: number): [number, number] {
    return [(lon - this.lon0) * this.mPerLon, (lat - this.lat0) * this.mPerLat];
  }

  toLonLat(x: number, y: number): [number, number] {
    return [this.lon0 + x / this.mPerLon, this.lat0 + y / this.mPerLat];
  }

  roadName(d: number): string {
    const lap = this.lapDistance(d);
    let name = '';
    for (const r of this.file.roads ?? []) if (r.d <= lap) name = r.name;
    return name;
  }

  private computeSafeSpeed(): [Float64Array, Float64Array] {
    const v = new Float64Array(this.n).fill(30);
    const R = 2; // samples each side, so mapping noise doesn't read as a corner
    for (let i = R; i < this.n - R; i++) {
      const h1 = Math.atan2(this.y[i] - this.y[i - R], this.x[i] - this.x[i - R]);
      const h2 = Math.atan2(this.y[i + R] - this.y[i], this.x[i + R] - this.x[i]);
      const turn = Math.abs(wrapAngle(h2 - h1));
      if (turn > 2.2) v[i] = 4; // a U-turn within the road's width
      else if (turn > 0.35) v[i] = Math.max(4, Math.sqrt((LATERAL_G * R * this.step) / turn));
    }
    const back = v.slice();
    const braking = (next: number) => Math.sqrt(next ** 2 + 2 * BRAKE_G * this.step);
    for (let i = this.n - 2; i >= 0; i--) v[i] = Math.min(v[i], braking(v[i + 1]));
    for (let i = 1; i < this.n; i++) back[i] = Math.min(back[i], braking(back[i - 1]));
    return [v, back];
  }
}

/** `n` samples of a line, `step` metres apart, when its own samples lie at the distances `at`. */
export function evenly(line: Line, at: ArrayLike<number>, n: number, step: number): Line {
  const out: Line = { x: new Float64Array(n), y: new Float64Array(n), z: new Float64Array(n), n };
  const end = at[line.n - 1];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.min(i * step, end);
    while (j < line.n - 2 && at[j + 1] < d) j++;
    const span = at[j + 1] - at[j];
    const f = span > 0 ? Math.min(1, (d - at[j]) / span) : 0;
    for (const k of ['x', 'y', 'z'] as const) out[k][i] = line[k][j] + f * (line[k][j + 1] - line[k][j]);
  }
  return out;
}
