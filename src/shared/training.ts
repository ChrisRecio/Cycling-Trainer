import type { DriftReading } from './drift';
import type { RideSamples } from './rides';

/** Lengths of the best-power table, seconds. */
export const BEST_SECONDS = [5, 60, 300, 1200, 3600] as const;
/** Lengths of the power curve, seconds: close together where power falls fast. */
export const CURVE_SECONDS = [
  1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 420, 600, 900, 1200, 1800, 2700, 3600, 5400, 7200, 10800, 14400,
    18000, 21600,
] as const;
const BIN = 10; // watts

/** What training history needs from a ride, so the samples need not be loaded again. */
export interface RideStats {
  /** Power as the body feels it: hard surges count for more than the plain average. */
  weightedPower: number;
  /** Highest average power for each of BEST_SECONDS; null when the ride was shorter. */
  best: (number | null)[];
  /** Highest average power for each of CURVE_SECONDS, as far as the ride is long. */
  curve: number[];
  /** Seconds spent in each 10-watt step from zero. */
  powerSeconds: number[];
}

/** One value per second of ride time, however the samples are spaced. */
export function perSecond(s: RideSamples, key: keyof RideSamples = 'power'): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.t.length; i++) while (out.length < Math.round(s.t[i])) out.push(s[key][i]);
  return out;
}

/** Averages over every window of `n` seconds. */
function rolling(v: number[], n: number): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i] - (i >= n ? v[i - n] : 0);
    if (i >= n - 1) out.push(sum / n);
  }
  return out;
}

/** Power as the body feels it, from one value per second. */
export function weighted(watts: number[]): number {
  const smooth = rolling(watts, 30);
  return (smooth.reduce((a, w) => a + w ** 4, 0) / Math.max(1, smooth.length)) ** 0.25;
}

/** The best average over `n` seconds, from running totals; null when the ride was shorter. */
function bestOver(totals: Float64Array, n: number): number | null {
  if (totals.length <= n) return null;
  let best = 0;
  for (let i = n; i < totals.length; i++) best = Math.max(best, totals[i] - totals[i - n]);
  return Math.round(best / n);
}

/** The best of several rides at each length. */
export function bestCurve(curves: number[][]): number[] {
  const longest = Math.max(0, ...curves.map((c) => c.length));
  return Array.from({ length: longest }, (_, i) => Math.max(...curves.map((c) => c[i] ?? 0)));
}

/** The best of the six weeks before a moment, not counting try-outs. */
export function curveBefore(rides: HistoryRide[], before: string): number[] {
  const end = Date.parse(before);
  return bestCurve(rides.filter((r) => !r.demo && Date.parse(r.startedAt) < end
    && Date.parse(r.startedAt) >= end - RECENT_DAYS * 86400_000).map((r) => r.stats.curve));
}

export function rideStats(samples: RideSamples): RideStats {
  const watts = perSecond(samples);
  const totals = new Float64Array(watts.length + 1);
  watts.forEach((w, i) => { totals[i + 1] = totals[i] + w; });
  const powerSeconds: number[] = [];
  for (const w of watts) {
    const b = Math.floor(Math.max(0, w) / BIN);
    while (powerSeconds.length <= b) powerSeconds.push(0);
    powerSeconds[b]++;
  }
  return {
    weightedPower: Math.round(weighted(watts)),
    best: BEST_SECONDS.map((n) => bestOver(totals, n)),
    curve: CURVE_SECONDS.map((n) => bestOver(totals, n)).filter((w) => w !== null),
    powerSeconds,
  };
}

/** Training load of a ride: 100 is an hour as hard as you can hold. */
export const trainingLoad = (seconds: number, weightedPower: number, ftp: number): number =>
  (seconds / 3600) * (weightedPower / ftp) ** 2 * 100;

/** Power zones by share of FTP. The last has no upper end. */
export const ZONES: { name: string; from: number }[] = [
  { name: 'Easy', from: 0 }, { name: 'Endurance', from: 0.56 }, { name: 'Tempo', from: 0.76 },
  { name: 'Threshold', from: 0.91 }, { name: 'VO2 max', from: 1.06 }, { name: 'All-out', from: 1.21 },
];
export const zoneOf = (watts: number, ftp: number): number => ZONES.findLastIndex((z) => watts >= z.from * ftp - 1e-9);

/**
 * The FTP a ride shows: 95% of its best 20 minutes, or its best hour if that is more. Null when it was
 * too short to tell.
 */
export function ftpShown({ best }: Pick<RideStats, 'best'>): number | null {
  const [twenty, hour] = [best[BEST_SECONDS.indexOf(1200)], best[BEST_SECONDS.indexOf(3600)]];
  return twenty === null ? null : Math.round(Math.max(twenty * 0.95, hour ?? 0));
}

/** What the rider wants to do each week; an amount of 0 means no goal. */
export interface WeeklyGoal { unit: 'hours' | 'km' | 'rides'; amount: number }
export const GOAL_MAX = { hours: 40, km: 1500, rides: 14 };

const towards = (w: Week, unit: WeeklyGoal['unit']) => ({ hours: w.seconds / 3600, km: w.distance / 1000, rides: w.rides })[unit];

/** Progress this week, and how many weeks in a row the goal was met. This week only counts once it is met. */
export function goalProgress(weeks: Week[], goal: WeeklyGoal): { done: number; met: boolean; streak: number } | null {
  if (!(goal.amount > 0)) return null;
  const met = weeks.map((w) => towards(w, goal.unit) >= goal.amount - 1e-6);
  const thisWeek = met.at(-1)!;
  const before = met.slice(0, -1);
  const miss = before.lastIndexOf(false);
  return { done: towards(weeks.at(-1)!, goal.unit), met: thisWeek, streak: before.length - 1 - miss + (thisWeek ? 1 : 0) };
}

export interface HistoryRide {
  startedAt: string; seconds: number; distance: number; ascent: number; kilojoules: number; demo: boolean;
  /** FTP on the day. Rides saved before it was kept use today's. */
  ftp?: number;
  /** How far heart rate drifted up, or why the ride cannot tell. */
  drift?: DriftReading;
  stats: RideStats;
}
export interface Week { start: Date; rides: number; seconds: number; distance: number; ascent: number; kilojoules: number; load: number }

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const plusDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Weeks start on Monday. */
const monday = (d: Date) => plusDays(d, -((d.getDay() + 6) % 7));

export interface TrainingHistory {
  /** Oldest first; the last is the current week. */
  weeks: Week[];
  /** One entry a day, oldest first, ending today. */
  trend: { day: Date; fitness: number; fatigue: number }[];
  best: { seconds: number; ever: Best | null; recent: Best | null }[];
  zoneSeconds: number[];
}
export interface Best { watts: number; startedAt: string }

const RECENT_DAYS = 42;

export function trainingHistory(all: HistoryRide[], ftpNow: number, now = new Date(), weekCount = 12): TrainingHistory {
  const rides = all.filter((r) => !r.demo);
  const load = (r: HistoryRide) => trainingLoad(r.seconds, r.stats.weightedPower, r.ftp ?? ftpNow);
  const today = midnight(now);

  const weeks: Week[] = Array.from({ length: weekCount }, (_, i) => ({
    start: plusDays(monday(today), (i - weekCount + 1) * 7), rides: 0, seconds: 0, distance: 0, ascent: 0, kilojoules: 0, load: 0,
  }));
  const perDay = new Map<number, number>();
  for (const r of rides) {
    const at = midnight(new Date(r.startedAt));
    perDay.set(at.getTime(), (perDay.get(at.getTime()) ?? 0) + load(r));
    const w = weeks.find((x) => x.start.getTime() === monday(at).getTime());
    if (!w) continue;
    w.rides++;
    for (const k of ['seconds', 'distance', 'ascent', 'kilojoules'] as const) w[k] += r[k];
    w.load += load(r);
  }

  // Fitness follows the load of about six weeks, fatigue that of about one.
  const trend: TrainingHistory['trend'] = [];
  const first = Math.min(...perDay.keys(), weeks[0].start.getTime());
  let fitness = 0;
  let fatigue = 0;
  for (let day = new Date(first); day <= today; day = plusDays(day, 1)) {
    const l = perDay.get(day.getTime()) ?? 0;
    fitness += (l - fitness) / 42;
    fatigue += (l - fatigue) / 7;
    if (day >= weeks[0].start) trend.push({ day, fitness, fatigue });
  }

  const since = plusDays(today, -RECENT_DAYS);
  const recent = rides.filter((r) => new Date(r.startedAt) >= since);
  const top = (from: HistoryRide[], i: number) => from.reduce<Best | null>((a, r) => {
    const watts = r.stats.best[i];
    return watts !== null && watts > (a?.watts ?? 0) ? { watts, startedAt: r.startedAt } : a;
  }, null);
  const zoneSeconds = ZONES.map(() => 0);
  for (const r of recent) r.stats.powerSeconds.forEach((n, b) => { zoneSeconds[zoneOf((b + 0.5) * BIN, r.ftp ?? ftpNow)] += n; });
  return { weeks, trend, best: BEST_SECONDS.map((seconds, i) => ({ seconds, ever: top(rides, i), recent: top(recent, i) })), zoneSeconds };
}
