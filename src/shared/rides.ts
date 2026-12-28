import type { Course } from './course';
import type { PictureRecord } from './frames';
import type { PacingRecord } from './pacing';
import type { RiderBody } from './physics';
import type { RaceRecord } from './race';
import type { Stretch } from './roads';
import type { Section } from './section';
import type { SegmentEffort } from './segments';
import type { Season } from './timeOfYear';
import type { Weather } from './weather';
import type { WorkoutRecord } from './workout';

/** One second of riding. Columns are parallel arrays to keep ride files small. */
export interface RideSamples {
  /** Ride time in seconds; stops while paused. */
  t: number[];
  /** Real time in seconds since the ride began. */
  wall: number[];
  /** Place on the course in metres, counted from the start line of lap one. It falls while riding back. */
  d: number[];
  power: number[];
  hr: number[];
  cadence: number[];
  speed: number[];
}

export interface RideSummary {
  id: string;
  courseId: string;
  courseName: string;
  startedAt: string; // ISO time
  startDistance: number;
  /** Where the ride was to finish, when that was before the end of its last lap. */
  finishDistance?: number;
  distance: number;
  seconds: number;
  ascent: number;
  avgPower: number;
  avgHr: number;
  finished: boolean;
  /**
   * The ride up to the finish line, when the rider reached it. What follows is cooling down. Missing in rides saved
   * before version 0.17.
   */
  finish?: { seconds: number; avgPower: number; avgHr: number };
  /** The rider turned around on the way, so times for the whole route do not count. */
  turned?: boolean;
  /** Ridden in demo mode, without a trainer. */
  demo: boolean;
  workout?: WorkoutRecord;
  /** Raced against simulated riders. */
  race?: RaceRecord;
  /** The pacing plan the rider followed. */
  pacing?: PacingRecord;
  /** Laps chosen at the start, so a ride that was cut off can carry on to the same finish. */
  laps?: number;
  /** The roads taken, on a ride where you chose the way at junctions. */
  route?: Stretch[];
  /** FTP on the day of the ride. */
  ftp?: number;
  /** How smoothly the ride was drawn. Missing in rides saved before version 0.20. */
  picture?: PictureRecord;
  /** What a replay needs to look as the ride did. Missing in rides saved before version 0.20. */
  scene?: RideScene;
}

export interface RideScene { weather: Weather; season: Season; body: RiderBody; drafting: boolean }

export interface Ride extends RideSummary {
  samples: RideSamples;
  efforts: SegmentEffort[];
}

export type RideHeader = Pick<Ride,
  'id' | 'courseId' | 'courseName' | 'startedAt' | 'startDistance' | 'finishDistance' | 'demo' | 'workout' | 'race' | 'pacing' | 'laps' | 'route' | 'ftp' | 'scene'>;

export function emptySamples(): RideSamples {
  return { t: [], wall: [], d: [], power: [], hr: [], cadence: [], speed: [] };
}

/** Metres ridden up to each sample, whichever way the rider was going. */
export function ridden(d: number[], from = d[0] ?? 0): number[] {
  let sum = 0;
  return d.map((x, i) => { sum += Math.abs(x - (i ? d[i - 1] : from)); return sum; });
}

/** Work done and peaks, worked out from the samples so rides saved by older versions have them too. */
export interface RideTotals { kilojoules: number; maxPower: number; maxHr: number; maxSpeed: number; avgCadence: number }

export function rideTotals(s: RideSamples): RideTotals {
  const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b), 0);
  let joules = 0;
  for (let i = 0; i < s.t.length; i++) joules += s.power[i] * (s.t[i] - (i ? s.t[i - 1] : 0));
  return {
    kilojoules: joules / 1000, maxPower: max(s.power), maxHr: max(s.hr), maxSpeed: max(s.speed),
    avgCadence: meanPositive(s.cadence),
  };
}

/**
 * Calories burned. Riders turn roughly 24% of what they burn into work at the pedals, and a
 * kilocalorie is 4.184 kJ, so the two nearly cancel out: about one kilocalorie per kilojoule.
 */
export const caloriesFor = (kilojoules: number): number => kilojoules / 4.184 / 0.24;

export const SAMPLE_KEYS = ['t', 'wall', 'd', 'power', 'hr', 'cadence', 'speed'] as const;

/** Mean of the values above zero, so sensor dropouts don't drag heart rate down. */
function meanPositive(v: number[]): number {
  let sum = 0;
  let n = 0;
  for (const x of v) if (x > 0) { sum += x; n++; }
  return n ? Math.round(sum / n) : 0;
}

export function summarize(
  header: RideHeader, samples: RideSamples, efforts: SegmentEffort[],
  elevation: (d: number) => number, finishAt: number,
): Ride {
  const n = samples.t.length;
  let ascent = 0;
  for (let i = 1; i < n; i++) ascent += Math.max(0, elevation(samples.d[i]) - elevation(samples.d[i - 1]));
  const line = samples.d.findIndex((d) => d >= finishAt - 0.02);
  const finished = line >= 0;
  const race = finished ? line + 1 : n;
  const turned = samples.d.slice(0, race).some((d, i) => i > 0 && d < samples.d[i - 1]);
  const mean = (v: number[]) => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0);
  return {
    ...header,
    distance: ridden(samples.d, header.startDistance).at(-1) ?? 0,
    seconds: n ? samples.t[n - 1] : 0,
    ascent, avgPower: mean(samples.power), avgHr: meanPositive(samples.hr),
    finished, ...(finished
      && { finish: { seconds: samples.t[line], avgPower: mean(samples.power.slice(0, race)),
      avgHr: meanPositive(samples.hr.slice(0, race)) } }),
    ...(turned && { turned }), samples, efforts,
  };
}

export interface EffortStats extends SegmentEffort { avgPower?: number; avgHr?: number }

/** Adds average power and heart rate to each effort. */
export function effortStats(ride: Pick<Ride, 'samples' | 'efforts'>): EffortStats[] {
  const { t, power, hr } = ride.samples;
  return ride.efforts.map((e) => {
    if (e.at === undefined) return e;
    const rows = t.flatMap((x, i) => (x > e.at! && x <= e.at! + e.seconds ? [i] : []));
    if (!rows.length) return e;
    return {
      ...e, avgPower: Math.round(rows.reduce((sum, i) => sum + power[i], 0) / rows.length),
      avgHr: meanPositive(rows.map((i) => hr[i])),
    };
  });
}

export interface BoardEntry extends EffortStats { rideId: string; startedAt: string }

/** Every effort on each segment of a course, fastest first. Try-outs without a trainer do not count. */
export function leaderboards(
  rides: (Pick<Ride, 'id' | 'startedAt' | 'courseId' | 'demo'> & { efforts: EffortStats[] })[], courseId: string,
): Map<string, BoardEntry[]> {
  const boards = new Map<string, BoardEntry[]>();
  for (const r of rides) {
    if (r.courseId !== courseId || r.demo) continue;
    for (const e of r.efforts) {
      const board = boards.get(e.segmentId) ?? [];
      board.push({ ...e, rideId: r.id, startedAt: r.startedAt });
      boards.set(e.segmentId, board);
    }
  }
  // A tie goes to whoever set the time first.
  for (const b of boards.values()) b.sort((x, y) => x.seconds - y.seconds || x.startedAt.localeCompare(y.startedAt) || x.lap - y.lap);
  return boards;
}

/**
 * Times for the whole route from the start line to the finish, by number of laps, fastest first.
 * Rides of only a part of it do not count.
 */
export function routeTimes(rides: (RideSummary & { efforts?: unknown })[], course: { id: string; lapLength: number }): Map<number,
  BoardEntry[]> {
  const boards = new Map<number, BoardEntry[]>();
  for (const r of rides) {
    if (r.courseId !== course.id || r.demo || !r.finished || r.turned || r.startDistance > 0 || r.finishDistance) continue;
    const laps = r.finish && r.laps ? r.laps : Math.round(r.distance / course.lapLength);
    if (laps < 1) continue;
    boards.set(laps, [...(boards.get(laps) ?? []), {
      segmentId: 'route', lap: 0, ...(r.finish ?? { seconds: r.seconds, avgPower: r.avgPower, avgHr: r.avgHr }), rideId: r.id,
        startedAt: r.startedAt,
    }]);
  }
  for (const b of boards.values()) b.sort((x, y) => x.seconds - y.seconds || x.startedAt.localeCompare(y.startedAt));
  return boards;
}

/** Times for the same part of a course, fastest first, whichever lap it was ridden on. */
export function sectionTimes(rides: (RideSummary & { efforts?: unknown })[], course: Pick<Course, 'lapLength' | 'isLoop'> & { id: string },
  { start, finish }: Section): BoardEntry[] {
  const L = course.lapLength;
  return rides.flatMap((r) => {
    if (r.courseId !== course.id || r.demo || !r.finish || r.turned || !(r.finishDistance || r.laps)) return [];
    const off = Math.abs(r.startDistance - start);
    const apart = course.isLoop ? Math.min(off % L, L - (off % L)) : off;
    const length = (r.finishDistance ?? r.laps! * L) - r.startDistance;
    if (apart > 1 || Math.abs(length - (finish - start)) > 1) return [];
    return [{ segmentId: 'section', lap: 0, ...r.finish, rideId: r.id, startedAt: r.startedAt }];
  }).sort((x, y) => x.seconds - y.seconds || x.startedAt.localeCompare(y.startedAt));
}

/** Place of a time among others: 1 for the fastest. */
export const placeOf = (seconds: number, others: number[]): number => 1 + others.filter((x) => x < seconds).length;

export function interpolate(xs: number[], ys: number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[hi]) return ys[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid; else hi = mid;
  }
  const span = xs[hi] - xs[lo];
  return span > 0 ? ys[lo] + ((ys[hi] - ys[lo]) * (x - xs[lo])) / span : ys[lo];
}

/** Replays a past ride, lined up so it passes your start point as you set off. */
export class Ghost {
  private readonly d: number[];
  private readonly t: number[];
  private readonly t0: number;
  readonly finalDistance: number;

  constructor(readonly ride: Pick<Ride, 'samples' | 'startedAt'>, startDistance: number) {
    const d = this.d = Ghost.wayOut(ride);
    const t = this.t = ride.samples.t.slice(0, d.length);
    if (!Ghost.covers(ride, startDistance)) throw new Error('That ride does not pass your start point.');
    this.t0 = interpolate(d, t, startDistance);
    this.finalDistance = d[d.length - 1];
  }

  /** Up to where the rider turned round to cool down. */
  private static wayOut({ samples: { d } }: Pick<Ride, 'samples'>): number[] {
    const back = d.findIndex((x, i) => i > 0 && x < d[i - 1]);
    return back < 0 ? d : d.slice(0, back);
  }

  static covers(ride: Pick<Ride, 'samples'>, startDistance: number): boolean {
    const d = Ghost.wayOut(ride);
    return d.length > 1 && d[0] <= startDistance + 20 && d[d.length - 1] > startDistance + 20;
  }

  distanceAt(rideTime: number): number {
    return interpolate(this.t, this.d, this.t0 + rideTime);
  }

  /** Seconds you are ahead (+) or behind (-) at your current distance; null once the ghost's ride ended before it. */
  lead(rideTime: number, distance: number): number | null {
    if (distance > this.finalDistance) return null;
    return interpolate(this.d, this.t, distance) - this.t0 - rideTime;
  }
}
