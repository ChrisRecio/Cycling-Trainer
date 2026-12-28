import type { PacingRecord } from './pacing';
import type { Ride } from './rides';

/** What to eat and drink on the bike, for each hour: grams of carbohydrate and millilitres. */
export interface Fuel { carbs: number; fluid: number }
export const DEFAULT_FUEL: Fuel = { carbs: 60, fluid: 600 };
export const FUEL_MAX: Fuel = { carbs: 150, fluid: 1500 };
const EVERY: Fuel = { carbs: 20 * 60, fluid: 15 * 60 }; // seconds

export function cleanFuel(f: Partial<Fuel> | null | undefined): Fuel {
  const num = (k: keyof Fuel) => { const v = f?.[k]; return typeof v === 'number' && Number.isFinite(v)
    ? Math.round(Math.min(FUEL_MAX[k], Math.max(0, v))) : DEFAULT_FUEL[k]; };
  return { carbs: num('carbs'), fluid: num('fluid') };
}

/** What to take now; 0 for what is not due. */
export type Reminder = Fuel;

/** In whole words, so a voice can read it too. */
export function reminderText({ carbs, fluid }: Reminder): string {
  const parts = [carbs && `eat ${carbs} grams of carbs`, fluid && `drink ${fluid} millilitres`].filter(Boolean).join(' and ');
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}

/** Says when to eat and drink, by the clock of the ride. `from` is where that clock stands when it begins. */
export class FuelReminders {
  constructor(private readonly fuel: Fuel, private last = 0) {}

  private portion(k: keyof Fuel): number { return Math.round((this.fuel[k] * EVERY[k]) / 3600); }

  /** What came due since the last call. */
  due(time: number): Reminder | null {
    const ask = (k: keyof Fuel) => (Math.floor(time / EVERY[k]) > Math.floor(this.last / EVERY[k]) ? this.portion(k) : 0);
    const now = { carbs: ask('carbs'), fluid: ask('fluid') };
    this.last = time;
    return now.carbs || now.fluid ? now : null;
  }

  /** Seconds until the next of each; null for what is switched off. */
  next(time: number): { [k in keyof Fuel]: number | null } {
    const wait = (k: keyof Fuel) => (this.portion(k) ? EVERY[k] - (time % EVERY[k]) : null);
    return { carbs: wait('carbs'), fluid: wait('fluid') };
  }
}

/* ---------- how well a ride kept to its plan ---------- */

const CHUNK = 100; // metres that each target of a plan lasts
const SMOOTH = 30; // seconds
const NEAR = { watts: 10, share: 0.05 }; // whichever is more

export interface ReviewPart { from: number; to: number; seconds: number; asked: number; ridden: number }

export interface PacingReview {
  /** Shares of the time. */
  on: number; over: number; under: number;
  /** Power that counts hard stretches for more, as planned and as ridden. */
  normalAsked: number; normalRidden: number;
  parts: ReviewPart[];
  /** Place on the course, and smoothed watts there. */
  trace: { d: number[]; asked: number[]; ridden: number[] };
}

/** The length of each part, so that there are at most a dozen and their ends are round numbers. */
function partLength(length: number, unit: number): number {
  return ([1, 2, 5, 10, 20].find((n) => length / (n * unit) <= 12) ?? 50) * unit;
}

/**
 * Compares the watts of a ride with the plan it followed, up to the finish. Both are smoothed alike, so the
 * seconds it takes to answer a new target do not count as a mistake. `unit` is a kilometre or a mile in metres.
 */
export function reviewPacing(ride: Pick<Ride, 'samples' | 'startDistance' | 'finish'> & { pacing?: PacingRecord },
  unit: number): PacingReview | null {
  const { samples: s, startDistance: start } = ride;
  const targets = ride.pacing?.targets;
  if (!targets?.length) return null;
  const until = ride.finish?.seconds ?? Infinity;
  const size = partLength(targets.length * CHUNK, unit);
  const time = { on: 0, over: 0, under: 0 };
  const fourth = { asked: 0, ridden: 0 };
  const parts: ReviewPart[] = [];
  const trace: PacingReview['trace'] = { d: [], asked: [], ridden: [] };
  let asked = targets[0];
  let ridden = targets[0]; // the first seconds of getting going are nobody's mistake
  let total = 0;
  for (let i = 0; i < s.t.length && s.t[i] <= until; i++) {
    const dt = s.t[i] - (i ? s.t[i - 1] : 0);
    const at = s.d[i] - start;
    const target = targets[Math.min(targets.length - 1, Math.max(0, Math.floor(at / CHUNK)))];
    const k = Math.min(1, dt / SMOOTH);
    asked += (target - asked) * k;
    ridden += (s.power[i] - ridden) * k;
    const off = ridden - asked;
    time[Math.abs(off) <= Math.max(NEAR.watts, asked * NEAR.share) ? 'on' : off > 0 ? 'over' : 'under'] += dt;
    fourth.asked += asked ** 4 * dt;
    fourth.ridden += ridden ** 4 * dt;
    total += dt;
    trace.d.push(s.d[i]);
    trace.asked.push(asked);
    trace.ridden.push(ridden);
    const n = Math.max(0, Math.ceil(at / size) - 1);
    const from = start + n * size;
    if (parts.at(-1)?.from !== from) parts.push({ from, to: from, seconds: 0, asked: 0, ridden: 0 });
    const p = parts.at(-1)!;
    p.to = s.d[i];
    p.seconds += dt;
    p.asked += target * dt;
    p.ridden += s.power[i] * dt;
  }
  if (total < 60) return null;
  return {
    on: time.on / total, over: time.over / total, under: time.under / total,
    normalAsked: (fourth.asked / total) ** 0.25, normalRidden: (fourth.ridden / total) ** 0.25,
    parts: parts.filter((p) => p.seconds > 0).map((p) => ({ ...p, asked: p.asked / p.seconds, ridden: p.ridden / p.seconds })), trace,
  };
}
