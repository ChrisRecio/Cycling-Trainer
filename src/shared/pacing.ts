import type { Course } from './course';
import { stepSpeed, type RiderBody } from './physics';
import { airShare, CALM, heatLoss, isCalm, windOn, type Conditions } from './raceDay';
import type { Fuel } from './rehearsal';

/** Planned effort as a share of FTP, counting hard stretches for more than easy ones, as normalized power does. */
export const PACING_RANGE = { min: 50, max: 110 };

/** A ride along a plan, and the time it was meant to take. */
export interface PacingRecord {
  effort: number;
  seconds: number;
  /** Watts for each 100 metres from the start. Missing in rides saved before version 0.19, as is the rest. */
  targets?: number[];
  /** The weather the plan was made for, and the time it was meant to take in it. */
  raceDay?: Conditions & { seconds: number };
  /** Reminded to eat and drink this much an hour. */
  fuel?: Fuel;
}

export interface PacingOptions {
  course: Course;
  start: number;
  finish: number;
  body: RiderBody;
  ftp: number;
  /** Percent of FTP. */
  effort: number;
  /** Weather on race day. */
  conditions?: Conditions;
}

const CHUNK = 100; // metres
const STEP = 1; // seconds
const LONGEST = 24 * 3600;
const ROUND = 5; // watts, as finely as anyone can hold
const NORMAL = 30; // seconds that normalized power averages over
/** How much more to push where the road slows you down. Every plan tries these and keeps the fastest on race day. */
const SHAPES = [0, 0.2, 0.35, 0.5, 0.65];
const MOST = 1.2; // a climb never asks for more than this share of FTP

interface Run { seconds: number; normal: number; average: number; at: number[] }

/**
 * Target watts along a route. For the same strain on the legs it is faster to ride harder uphill and easier
 * downhill, because the air takes most of the extra work at speed. Times come from the same physics as the ride.
 * Heat lowers the watts. Wind changes only the race-day time: following it as well as the hills gained nothing on the
 * Ironman courses. `seconds` is what the watts take in the still air of the ride, `raceSeconds` on race day.
 */
export class PacingPlan {
  readonly seconds: number;
  readonly raceSeconds: number;
  readonly conditions: Conditions;
  readonly average: number;
  readonly normal: number;
  /** Watts for each 100 metres from the start. */
  readonly watts: number[];
  private readonly at: number[];

  constructor(private readonly o: PacingOptions) {
    const { course, start, finish, ftp, effort } = o;
    const count = Math.max(1, Math.ceil((finish - start) / CHUNK));
    // The road over the next few hundred metres, so the target does not flicker.
    const grades = Array.from({ length: count }, (_, i) => {
      const a = start + Math.max(0, i - 1) * CHUNK;
      const b = Math.min(finish, start + (i + 2) * CHUNK);
      return (course.elevation(b) - course.elevation(a)) / Math.max(1, b - a);
    });
    const conditions = this.conditions = o.conditions ?? CALM;
    const calm = isCalm(conditions);
    const goal = ((ftp * effort) / 100) * (1 - heatLoss(conditions));
    let best: { watts: number[]; run: Run } | null = null;
    for (const k of SHAPES) {
      const shape = grades.map((g) => shapeOf(g, k));
      let base = goal;
      let watts: number[] = [];
      let run: Run | null = null;
      for (let i = 0; i < 4; i++) {
        watts = shape.map((s) => Math.round(Math.min(ftp * MOST, base * s) / ROUND) * ROUND);
        run = this.ride(watts, calm ? null : conditions);
        base *= goal / run.normal;
      }
      if (!best || run!.seconds < best.run.seconds) best = { watts, run: run! };
    }
    this.watts = best!.watts;
    ({ seconds: this.seconds, average: this.average, normal: this.normal, at: this.at } = calm ? best!.run : this.ride(this.watts, null));
    this.raceSeconds = best!.run.seconds;
  }

  /** Ride the plan, in the weather given or in still air. */
  private ride(watts: number[], weather: Conditions | null): Run {
    const { course, start, finish, body } = this.o;
    const air = weather ? airShare(weather.temp) : 1;
    const at: number[] = [0];
    let [d, speed, t, joules, smooth, fourth] = [start, 0, 0, 0, watts[0], 0];
    while (d < finish && t < LONGEST) {
      const power = watts[Math.min(watts.length - 1, Math.floor((d - start) / CHUNK))];
      speed = stepSpeed(body, { speed, power, grade: course.gradeAt(d), elevation: course.elevation(d), maxSpeed: course.safeSpeedAt(d),
        draft: 1, air, ...(weather?.wind && { wind: windOn(weather, course.segmentHeading(d)) }) }, STEP);
      const next = d + Math.max(0.2, speed) * STEP;
      while (at.length * CHUNK + start <= Math.min(next, finish)) at.push(t + STEP * ((at.length * CHUNK + start - d) / (next - d)));
      const share = next > finish ? (finish - d) / (next - d) : 1;
      d = next;
      t += STEP * share;
      joules += power * STEP * share;
      smooth += (power - smooth) * (STEP / NORMAL);
      fourth += smooth ** 4 * STEP * share;
    }
    at.push(t);
    return { seconds: t, normal: (fourth / t) ** 0.25, average: joules / t, at };
  }

  /** What a ride keeps of the plan it follows. */
  record(fuel: Fuel | null): PacingRecord {
    return {
      effort: this.o.effort, seconds: Math.round(this.seconds), targets: this.watts,
      ...(!isCalm(this.conditions) && { raceDay: { ...this.conditions, seconds: Math.round(this.raceSeconds) } }), ...(fuel && { fuel }),
    };
  }

  private index(d: number): number { return Math.min(this.watts.length - 1, Math.max(0, Math.floor((d - this.o.start) / CHUNK))); }

  target(d: number): number { return this.watts[this.index(d)]; }

  /** The next clear change: how far on, and the watts from there. */
  next(d: number): { distance: number; watts: number } | null {
    const now = this.target(d);
    for (let i = this.index(d) + 1; i < this.watts.length; i++) {
      if (Math.abs(this.watts[i] - now) >= Math.max(15, now * 0.1)) return { distance: this.o.start + i * CHUNK - d, watts: this.watts[i] };
    }
    return null;
  }

  /** Planned seconds from the start to a place. */
  timeAt(d: number): number {
    const x = (Math.min(this.o.finish, Math.max(this.o.start, d)) - this.o.start) / CHUNK;
    const i = Math.min(Math.floor(x), this.at.length - 2);
    const end = i === this.at.length - 2 ? (this.o.finish - this.o.start) / CHUNK : i + 1;
    return this.at[i] + (this.at[i + 1] - this.at[i]) * Math.min(1, end > i ? (x - i) / (end - i) : 1);
  }

  /** What the plan asks for on climbs, flat road and descents, for a summary in words. */
  byRoad(): { climbs: number | null; flat: number | null; descents: number | null } {
    const { course, start } = this.o;
    const sums = { climbs: [0, 0], flat: [0, 0], descents: [0, 0] };
    this.watts.forEach((w, i) => {
      const g = course.gradeAt(start + (i + 0.5) * CHUNK);
      const s = sums[g > 0.03 ? 'climbs' : g < -0.03 ? 'descents' : 'flat'];
      s[0] += w; s[1]++;
    });
    const mean = ([w, n]: number[]) => (n ? Math.round(w / n / ROUND) * ROUND : null);
    return { climbs: mean(sums.climbs), flat: mean(sums.flat), descents: mean(sums.descents) };
  }
}

/** Share of the base power for a gradient. `k` is how strongly to follow the hills. */
function shapeOf(grade: number, k: number): number {
  if (grade >= 0) return 1 + k * Math.min(1, grade / 0.06);
  return Math.max(0, 1 + k * 1.6 * (grade / 0.05));
}
