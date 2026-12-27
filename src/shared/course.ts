/** Course geometry: a road path in local metres with elevation, gradient and safe cornering speeds. */

export interface CourseMarker { name: string; d: number }

export type CourseKind = 'race' | 'flat' | 'rolling' | 'climb';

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

export class Course {
  readonly n: number;
  /** Distance of each sample along one lap, metres. Samples are evenly spaced. */
  readonly step: number;
  readonly lapLength: number;
  readonly isLoop: boolean;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  /** Gradient at each sample as a fraction (0.05 = 5%). */
  readonly grade: Float64Array;
  /** Highest speed at each sample that still makes the coming corners, m/s. */
  readonly safeSpeed: Float64Array;
  /** The same for riding the course backwards. */
  private readonly safeSpeedBack: Float64Array;
  readonly gainPerLap: number;
  readonly minZ: number;
  readonly maxZ: number;
  private readonly lon0: number;
  private readonly lat0: number;
  private readonly mPerLon: number;
  private readonly mPerLat = RAD * EARTH_R;

  constructor(readonly file: CourseFile) {
    const pts = file.points;
    if (pts.length < 2) throw new Error('A course needs at least two points.');
    [this.lon0, this.lat0] = pts[0];
    this.mPerLon = this.mPerLat * Math.cos(this.lat0 * RAD);

    const cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) {
      cum[i] = cum[i - 1] + haversine(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
    this.lapLength = cum[pts.length - 1];
    if (!(this.lapLength > 100)) throw new Error('The course is too short to ride.');

    this.n = Math.max(2, Math.round(this.lapLength / 15) + 1);
    this.step = this.lapLength / (this.n - 1);
    this.x = new Float64Array(this.n);
    this.y = new Float64Array(this.n);
    this.z = new Float64Array(this.n);
    let j = 0;
    for (let i = 0; i < this.n; i++) {
      const d = Math.min(i * this.step, this.lapLength);
      while (j < pts.length - 2 && cum[j + 1] < d) j++;
      const span = cum[j + 1] - cum[j];
      const f = span > 0 ? Math.min(1, (d - cum[j]) / span) : 0;
      this.x[i] = (pts[j][0] + f * (pts[j + 1][0] - pts[j][0]) - this.lon0) * this.mPerLon;
      this.y[i] = (pts[j][1] + f * (pts[j + 1][1] - pts[j][1]) - this.lat0) * this.mPerLat;
      this.z[i] = pts[j][2] + f * (pts[j + 1][2] - pts[j][2]);
    }
    const last = this.n - 1;
    this.isLoop = Math.hypot(this.x[last] - this.x[0], this.y[last] - this.y[0]) < 60
      && Math.abs(this.z[last] - this.z[0]) < 5;

    this.grade = new Float64Array(this.n);
    let gain = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(last, i + 1);
      this.grade[i] = (this.z[b] - this.z[a]) / ((b - a) * this.step);
      if (i > 0) gain += Math.max(0, this.z[i] - this.z[i - 1]);
      lo = Math.min(lo, this.z[i]);
      hi = Math.max(hi, this.z[i]);
    }
    this.gainPerLap = gain;
    this.minZ = lo;
    this.maxZ = hi;
    [this.safeSpeed, this.safeSpeedBack] = this.computeSafeSpeed();
  }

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
    const s = this.lapDistance(d) / this.step;
    const i = Math.min(this.n - 2, Math.floor(s));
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
    const i = Math.min(this.n - 2, Math.floor(this.lapDistance(d) / this.step));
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
    let x = 0, y = 0, z = 0, nx = 0, ny = 0;
    for (let u = -ROUNDED_OVER / 2; u < ROUNDED_OVER / 2 - 1e-6;) {
      // One straight piece at a time, from u to v.
      const lap = this.isLoop ? this.lapDistance(d + u) : this.lapDistance(d) + u;
      const i = Math.max(0, Math.min(this.n - 2, Math.floor(lap / this.step + 1e-9)));
      const last = !this.isLoop && i === this.n - 2; // the road runs on straight past its ends
      const v = last ? ROUNDED_OVER / 2 : Math.min(ROUNDED_OVER / 2, u + Math.max(1e-3, (i + 1) * this.step - lap));
      const area = bellArea(v) - bellArea(u);
      const along = (bellMoment(v) - bellMoment(u) + (lap - u) * area) / this.step - i * area;
      const dx = this.x[i + 1] - this.x[i];
      const dy = this.y[i + 1] - this.y[i];
      const length = Math.hypot(dx, dy) || 1;
      x += this.x[i] * area + dx * along;
      y += this.y[i] * area + dy * along;
      z += this.z[i] * area + (this.z[i + 1] - this.z[i]) * along;
      nx += (dy / length) * area;
      ny -= (dx / length) * area;
      u = v;
    }
    return { x, y, z, nx, ny };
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
