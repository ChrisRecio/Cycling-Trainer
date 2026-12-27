export interface Plan {
  id: string;
  name: string;
  description: string;
  weeks: { focus: string; /** Workout ids, in the order to ride them. */ rides: string[] }[];
}

/** The plan being followed. Without days, the next ride is simply the first one not yet done. */
export interface PlanProgress {
  planId: string;
  done: string[];
  /** Days of the week to ride on, Monday being 0. */
  weekdays?: number[];
  /** The day each ride is planned for, or was done on, as "2026-12-31". */
  days?: Record<string, string>;
}

/** Every plan has this many rides in a week. */
export const RIDES_A_WEEK = 3;
export const USUAL_WEEKDAYS = [1, 3, 5];

const week = (focus: string, ...rides: string[]) => ({ focus, rides });

export const PLANS: Plan[] = [
  {
    id: 'first-month', name: 'First month', description: 'Four weeks of three short rides to build the habit, ending with an FTP test.',
    weeks: [
      week('Settle in', 'recovery-30', 'tempo-3x8', 'endurance-45'),
      week('A little longer', 'endurance-45', 'tempo-3x8', 'endurance-60'),
      week('First harder efforts', 'tempo-3x8', 'sweet-spot-3x10', 'endurance-60'),
      week('Rest and test', 'recovery-30', 'endurance-45', 'ftp-ramp'),
    ],
  },
  {
    id: 'raise-ftp', name: 'Raise your FTP', description: 'Six weeks of three rides, from sweet spot to VO2 max. It starts and ends with a ramp test, so every target fits you.',
    weeks: [
      week('Test and base', 'ftp-ramp', 'sweet-spot-3x10', 'endurance-60'),
      week('Sweet spot', 'sweet-spot-3x12', 'over-unders', 'endurance-60'),
      week('More of it', 'sweet-spot-3x15', 'threshold-3x10', 'endurance-90'),
      week('Easy week', 'recovery-30', 'tempo-3x8', 'endurance-45'),
      week('Above threshold', 'vo2-5x3', 'threshold-2x20', 'endurance-90'),
      week('Sharpen and test', 'thirty-thirties', 'recovery-30', 'ftp-ramp'),
    ],
  },
  {
    id: 'long-course', name: 'Long-course bike build', description: 'Eight weeks of three rides for full-distance triathlon courses such as Lake Placid and Mont-Tremblant. Race-effort blocks grow, with an easy week after every three.',
    weeks: [
      week('Test and base', 'ftp-ramp', 'tempo-3x8', 'endurance-60'),
      week('First long blocks', 'sweet-spot-3x10', 'endurance-45', 'long-course-4x15'),
      week('Longer', 'sweet-spot-3x12', 'endurance-60', 'long-course-3x25'),
      week('Easy week', 'recovery-30', 'tempo-3x8', 'endurance-60'),
      week('Strength', 'threshold-3x10', 'endurance-60', 'long-course-3x25'),
      week('Longest blocks', 'sweet-spot-3x15', 'endurance-60', 'long-course-3x35'),
      week('Hold it', 'over-unders', 'endurance-60', 'long-course-3x35'),
      week('Freshen up', 'recovery-30', 'thirty-thirties', 'endurance-45'),
    ],
  },
];

export const rideKey = (weekIndex: number, rideIndex: number) => `${weekIndex + 1}.${rideIndex + 1}`;

export const planOf = (p: PlanProgress | null): Plan | null => PLANS.find((x) => x.id === p?.planId) ?? null;

/** What a file or a screen handed over, reduced to rides that exist in the plan. */
export function cleanProgress(p: PlanProgress | null): PlanProgress | null {
  const plan = planOf(p);
  if (!plan || !Array.isArray(p!.done)) return null;
  const keys = plan.weeks.flatMap((w, i) => w.rides.map((_, j) => rideKey(i, j)));
  const weekdays = cleanWeekdays(p!.weekdays);
  const days = Object.fromEntries(keys.filter((k) => isDay(p!.days?.[k])).map((k) => [k, p!.days![k]]));
  return { planId: plan.id, done: keys.filter((k) => p!.done.includes(k)), ...(weekdays && { weekdays, days }) };
}

function cleanWeekdays(v: unknown): number[] | null {
  const days = Array.isArray(v) ? [...new Set(v)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
  return days.length === RIDES_A_WEEK ? days : null;
}

/* ---------- days ---------- */

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v));
/** The rider's own calendar day, which sorts as text. */
export const dayOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function dateOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(day: string, n: number): string {
  const d = dateOf(day);
  d.setDate(d.getDate() + n);
  return dayOf(d);
}
export const mondayOf = (day: string): string => addDays(day, -((dateOf(day).getDay() + 6) % 7));

export interface PlannedRide { key: string; week: number; workoutId: string }

/** Rides still to do in the first unfinished week; empty once the plan is finished. */
export function ridesThisWeek(p: PlanProgress): PlannedRide[] {
  for (const [i, w] of (planOf(p)?.weeks ?? []).entries()) {
    const left = w.rides.map((workoutId, j) => ({ key: rideKey(i, j), week: i, workoutId })).filter((r) => !p.done.includes(r.key));
    if (left.length) return left;
  }
  return [];
}

/** Every ride still to do, in the order they will be ridden. */
export function ridesLeft(p: PlanProgress): PlannedRide[] {
  const left = (planOf(p)?.weeks ?? []).flatMap((w, i) => w.rides.map((workoutId, j) => ({ key: rideKey(i, j), week: i, workoutId })))
    .filter((r) => !p.done.includes(r.key));
  // A ride without a day keeps its place in the plan; sorting is stable.
  return p.days && left.every((r) => p.days![r.key]) ? left.sort((a, b) => p.days![a.key].localeCompare(p.days![b.key])) : left;
}

/** Rides planned for a day that has gone by. */
export const ridesMissed = (p: PlanProgress, today: string): PlannedRide[] => ridesLeft(p).filter((r) => (p.days?.[r.key] ?? today) < today);

/**
 * Put every ride still to do on the chosen days of the week, from `from` on. A week of the plan stays
 * within one calendar week, so one that no longer fits in this week starts next Monday.
 */
export function layOut(p: PlanProgress, weekdays: number[], from: string): PlanProgress {
  const days = { ...p.days };
  let monday = mondayOf(from);
  for (const [i, w] of (planOf(p)?.weeks ?? []).entries()) {
    const left = w.rides.map((_, j) => rideKey(i, j)).filter((k) => !p.done.includes(k));
    if (!left.length) continue;
    const free = () => [...weekdays].sort().map((d) => addDays(monday, d)).filter((d) => d >= from);
    if (free().length < left.length) monday = addDays(monday, 7);
    const on = free();
    left.forEach((k, n) => { days[k] = on[n]; });
    monday = addDays(monday, 7);
  }
  return { ...p, weekdays: [...weekdays].sort(), days };
}

export const moveRide = (p: PlanProgress, key: string, day: string): PlanProgress => ({ ...p, days: { ...p.days, [key]: day } });

/** Move a ride to a later day, and any ride already there a day further, and so on. */
export function putOff(p: PlanProgress, key: string, day: string): PlanProgress {
  const there = ridesLeft(p).find((r) => r.key !== key && p.days?.[r.key] === day);
  const moved = moveRide(p, key, day);
  return there ? putOff(moved, there.key, addDays(day, 1)) : moved;
}

/** Tick a ride by hand, or take the tick away. One done ahead of its day moves to today. */
export function tick(p: PlanProgress, key: string, today: string): PlanProgress {
  if (p.done.includes(key)) return { ...p, done: p.done.filter((k) => k !== key) };
  const done = { ...p, done: [...p.done, key] };
  return (p.days?.[key] ?? today) > today ? moveRide(done, key, today) : done;
}

/**
 * Tick off a finished workout if this week, or this day, asks for it. Rides within a week may be done in
 * any order. The calendar then shows it on the day it was done.
 */
export function afterWorkout(p: PlanProgress, workoutId: string, today = dayOf(new Date())): PlanProgress {
  const match = ridesLeft(p).find((r) => r.workoutId === workoutId && p.days?.[r.key] === today)
    ?? ridesThisWeek(p).find((r) => r.workoutId === workoutId);
  if (!match) return p;
  const done = { ...p, done: [...p.done, match.key] };
  return p.days ? moveRide(done, match.key, today) : done;
}
