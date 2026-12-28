import type { Bot } from './bots';
import type { Course } from './course';
import type { RiderBody } from './physics';
import { RaceField } from './race';
import { interpolate, type Ride } from './rides';
import { Trail } from './roads';
import { finishOf } from './session';
import { findSegments, type Segment } from './segments';

/** What the numbers on a replay show. */
export interface ReplayNumbers { power: number; hr: number; cadence: number; speed: number; grade: number }

/** Seconds of riding below which there is nothing to watch. */
export const REPLAY_MIN = 10;
export const canReplay = (ride: Pick<Ride, 'samples' | 'distance'>): boolean => ride.samples.t.length >= REPLAY_MIN && ride.distance > 20;

/** A saved ride, played back. It stands in for a live session wherever the world is drawn. */
export class Playback {
  readonly trail: Trail | null;
  readonly start: number;
  readonly line: number;
  readonly timer: { segments: Segment[] };
  readonly ghost = null;
  readonly running = true;
  readonly length: number;
  time = 0;
  private readonly t: number[];
  private readonly d: number[];
  private readonly v: number[];
  /** The way ridden from each sample to the next. */
  private readonly dirs: number[] = [];
  private at = 0;
  private place = { distance: 0, speed: 0 };

  /** `course` is the road as this ride took it. */
  constructor(readonly ride: Ride, readonly course: Course, private readonly field: RaceTracks | null = null) {
    const { samples: s } = ride;
    this.start = ride.startDistance;
    this.line = finishOf(course, ride.laps ?? course.maxLaps, ride.finishDistance);
    // The first sample is taken a second into the ride.
    this.t = [0, ...s.t];
    this.d = [this.start, ...s.d];
    this.v = [0, ...s.speed];
    let dir = 1;
    for (let i = 0; i < this.d.length - 1; i++) this.dirs.push(dir = Math.sign(this.d[i + 1] - this.d[i]) || dir);
    this.dirs.push(dir);
    this.trail = course instanceof Trail ? course : null;
    this.trail?.grow(s.d.at(-1)!);
    this.timer = { segments: findSegments(course) };
    this.length = this.t.at(-1)!;
    this.seek(0);
  }

  seek(time: number): void {
    this.time = Math.min(this.length, Math.max(0, time));
    this.at = this.index(this.time);
    this.place = this.between(this.time, this.at);
    this.field?.seek(this.time);
  }

  get ended(): boolean { return this.time >= this.length; }
  get distance(): number { return this.place.distance; }
  get speed(): number { return this.place.speed; }
  get dir(): number { return this.dirs[this.at]; }
  get bots(): { bots: Bot[] } { return this.field ?? NOBODY; }
  get input(): { power: number; cadence: number } { const { power, cadence } = this.numbers; return { power, cadence }; }

  get numbers(): ReplayNumbers {
    const { samples: s } = this.ride;
    const i = Math.min(this.at, s.t.length - 1); // a sample holds the second before it
    return { power: s.power[i], hr: s.hr[i], cadence: s.cadence[i], speed: this.speed,
      grade: this.dir * this.course.gradeAt(this.distance) };
  }

  /** Where the rider is at another moment, for a camera that waits there. */
  distanceAt(time: number): number {
    const t = Math.min(this.length, Math.max(0, time));
    return this.between(t, this.index(t)).distance;
  }

  private index(time: number): number {
    let lo = 0;
    let hi = this.t.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.t[mid] <= time) lo = mid; else hi = mid; }
    return lo;
  }

  /** A smooth path through the seconds that were saved, at the speeds that were saved. */
  private between(time: number, i: number): { distance: number; speed: number } {
    const [a, b] = [this.d[i], this.d[i + 1]];
    const span = this.t[i + 1] - this.t[i];
    if (!(span > 0)) return { distance: b, speed: this.v[i + 1] };
    const f = (time - this.t[i]) / span;
    const speed = this.v[i] + (this.v[i + 1] - this.v[i]) * f;
    const way = b - a;
    // Slopes this steep at most, or the path would run past a sample and back.
    const slope = (v: number) => Math.sign(way) * Math.min(v * span, 3 * Math.abs(way));
    const [m, n] = [slope(this.v[i]), slope(this.v[i + 1])];
    const distance = a + f * m + f * f * (3 * way - 2 * m - n) + f * f * f * (m + n - 2 * way);
    return { distance, speed };
  }
}
const NOBODY = { bots: [] };

/** The riders of a race, second by second, so any moment can be shown. */
export class RaceTracks {
  readonly bots: Bot[];

  private constructor(bots: Bot[], private readonly d: Float32Array[], private readonly cadence: Uint8Array[]) { this.bots = bots; }

  /**
   * Rides the race again from its seed, which gives the same riders at the same places. Null when it comes out
   * differently from the saved results, as it may after the rider's weight or a later version changed the field.
   */
  static of(ride: Ride, course: Course, body: RiderBody, drafting: boolean): RaceTracks | null {
    const { race: setup, ftp, samples } = ride;
    if (!setup || !ftp || (!ride.scene && !setup.results)) return null;
    const race = new RaceField({ ...setup, course, start: ride.startDistance,
      finish: finishOf(course, ride.laps ?? course.maxLaps, ride.finishDistance), body, ftp, drafting });
    const seconds = Math.ceil(samples.t.at(-1)!) + 1;
    const d = race.bots.map(() => new Float32Array(seconds + 1));
    const cadence = race.bots.map(() => new Uint8Array(seconds + 1));
    const note = (s: number) => race.bots.forEach((b, i) => { d[i][s] = b.d; cadence[i][s] = Math.max(0, b.cadence); });
    note(0);
    for (let s = 1; s <= seconds; s++) { race.update(1); note(s); }
    if (setup.results) {
      const now = new Map(race.results({ seconds: 0, avgPower: 0 }).map((r) => [r.name, r.seconds]));
      if (setup.results.some((r) => !r.you && Math.abs((now.get(r.name) ?? Infinity) - r.seconds) > 1)) return null;
    }
    return new RaceTracks(race.bots.map((b) => ({ ...b })), d, cadence);
  }

  seek(time: number): void {
    this.bots.forEach((b, i) => {
      const s = Math.min(this.d[i].length - 2, Math.floor(time));
      const step = this.d[i][s + 1] - this.d[i][s];
      b.d = this.d[i][s] + step * Math.min(1, time - s);
      b.speed = Math.abs(step);
      b.dir = Math.sign(step) || b.dir;
      b.cadence = this.cadence[i][s];
    });
  }
}

export interface Moment { name: string; time: number }
const LEAD = 4; // seconds shown before something happens
const HARD = 10; // seconds

/** Places in a ride worth jumping to, in the order they happened. `speed` writes a speed for people. */
export function moments(ride: Ride, segments: Segment[], speed: (ms: number) => string): Moment[] {
  const { t, power, speed: v } = ride.samples;
  const out: Moment[] = [{ name: 'Start', time: 0 }];
  for (const e of ride.efforts) {
    const s = segments.find((x) => x.id === e.segmentId);
    if (s && e.at !== undefined) out.push({ name: s.name, time: e.at });
  }
  const top = v.reduce((best, x, i) => (x > v[best] ? i : best), 0);
  if (v[top] > 0) out.push({ name: `Fastest, ${speed(v[top])}`, time: t[top] });
  let sum = 0;
  let most = 0;
  let from = 0;
  power.forEach((p, i) => {
    sum += p - (i >= HARD ? power[i - HARD] : 0);
    if (i >= HARD - 1 && sum > most) { most = sum; from = i - HARD + 1; }
  });
  if (most > 0) out.push({ name: `Hardest ${HARD} seconds, ${Math.round(most / HARD)} W`, time: t[from] });
  if (ride.finish) out.push({ name: 'Finish', time: ride.finish.seconds });
  return out.map((m) => ({ ...m, time: Math.max(0, m.time - LEAD) })).sort((a, b) => a.time - b.time);
}

/** The time at which the rider had ridden so far. `along` is metres ridden at each sample. */
export const timeAt = (ride: Pick<Ride, 'samples'>, along: number[], metres: number): number =>
  (metres <= 0 ? 0 : interpolate([0, ...along], [0, ...ride.samples.t], metres));
