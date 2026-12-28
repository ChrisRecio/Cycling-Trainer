import type { Race } from './racePlan';
import { LIBRARY } from './workoutLibrary';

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
  /** The weeks, once they differ from the plan as written. A race plan always has its own. */
  weeks?: Plan['weeks'];
  /** Rides left out on purpose. */
  skipped?: string[];
  /** Reasons to change the plan that the rider has already answered. */
  settled?: string[];
  race?: Race;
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
    id: 'raise-ftp', name: 'Raise your FTP',
      description: 'Six weeks of three rides, from sweet spot to VO2 max. It starts and ends with a ramp test, so every target fits you.',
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
    id: 'long-course', name: 'Long-course bike build',
      description: 'Eight weeks of three rides for full-distance triathlon courses such as Lake Placid and Mont-Tremblant. Race-effort blocks grow, with an easy week after every three.',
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

export function planOf(p: PlanProgress | null): Plan | null {
  if (p?.race && p.weeks) return { id: p.planId, name: p.race.name || 'Your race', description: '', weeks: p.weeks };
  const plan = PLANS.find((x) => x.id === p?.planId);
  return plan ? { ...plan, weeks: p!.weeks ?? plan.weeks } : null;
}

const MOST_WEEKS = 60;
/** Weeks as a file holds them, or null when any of it makes no sense. */
function cleanWeeks(v: unknown): Plan['weeks'] | null {
  if (!Array.isArray(v) || !v.length || v.length > MOST_WEEKS) return null;
  const weeks = v.map((w) => ({ focus: String(w?.focus ?? '').slice(0, 60), rides: Array.isArray(w?.rides) ? w.rides as string[] : [] }));
  return weeks.every((w) => w.rides.length && w.rides.length <= RIDES_A_WEEK && w.rides.every((id) => LIBRARY.some((x) => x.id === id)))
    ? weeks : null;
}
function cleanRace(r: Partial<Race> | undefined): Race | null {
  if (!r || !isDay(r.date) || !isDay(r.start)) return null;
  return { name: String(r.name ?? '').trim().slice(0, 60), date: r.date, start: r.start,
    kind: r.kind === 'half' || r.kind === 'road' ? r.kind : 'long' };
}

/** What a file or a screen handed over, reduced to rides that exist in the plan. */
export function cleanProgress(p: PlanProgress | null): PlanProgress | null {
  if (!p || !Array.isArray(p.done)) return null;
  const race = p.planId === 'race' ? cleanRace(p.race) : null;
  const written = PLANS.find((x) => x.id === p.planId);
  let weeks = cleanWeeks(p.weeks);
  if (written && weeks && weeks.map((w) => w.rides.length).join() !== written.weeks.map((w) => w.rides.length).join()) weeks = null;
  const plan = planOf({ planId: p.planId, done: [], ...(race && { race }), ...(weeks && { weeks }) });
  if (!plan) return null;
  const keys = plan.weeks.flatMap((w, i) => w.rides.map((_, j) => rideKey(i, j)));
  const weekdays = cleanWeekdays(p!.weekdays);
  const days = Object.fromEntries(keys.filter((k) => isDay(p!.days?.[k])).map((k) => [k, p!.days![k]]));
  return { planId: plan.id, done: keys.filter((k) => p!.done.includes(k)), ...(weekdays && { weekdays, days }),
    ...(weeks && { weeks }), ...(race && { race }),
    ...(Array.isArray(p.skipped) && p.skipped.length && { skipped: keys.filter((k) => p.skipped!.includes(k)) }),
    ...(Array.isArray(p.settled) && p.settled.length && { settled: p.settled.map(String).slice(-30) }) };
}

function cleanWeekdays(v: unknown): number[] | null {
  const days = Array.isArray(v) ? [...new Set(v)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
  return days.length === RIDES_A_WEEK ? days : null;
}

/* ---------- days ---------- */

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v));
/** The rider's own calendar day, which sorts as text. */
export const dayOf = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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

const isOpen = (p: PlanProgress, key: string) => !p.done.includes(key) && !p.skipped?.includes(key);

export interface PlannedRide { key: string; week: number; workoutId: string }

/** Rides still to do in the first unfinished week; empty once the plan is finished. */
export function ridesThisWeek(p: PlanProgress): PlannedRide[] {
  for (const [i, w] of (planOf(p)?.weeks ?? []).entries()) {
    const left = w.rides.map((workoutId, j) => ({ key: rideKey(i, j), week: i, workoutId })).filter((r) => isOpen(p, r.key));
    if (left.length) return left;
  }
  return [];
}

/** Every ride still to do, in the order they will be ridden. */
export function ridesLeft(p: PlanProgress): PlannedRide[] {
  const left = (planOf(p)?.weeks ?? []).flatMap((w, i) => w.rides.map((workoutId, j) => ({ key: rideKey(i, j), week: i, workoutId })))
    .filter((r) => isOpen(p, r.key));
  // A ride without a day keeps its place in the plan; sorting is stable.
  return p.days && left.every((r) => p.days![r.key]) ? left.sort((a, b) => p.days![a.key].localeCompare(p.days![b.key])) : left;
}

/**
 * The ride to do next. Weeks of a race plan never wait, so there it is today's ride, or else the first one of
 * this week or later, whatever was missed before.
 */
export function nextRide(p: PlanProgress, today: string): PlannedRide | undefined {
  const left = ridesLeft(p);
  if (!p.race) return left[0];
  const on = (r: PlannedRide) => p.days?.[r.key] ?? today;
  return left.find((r) => on(r) === today) ?? left.find((r) => on(r) >= mondayOf(today));
}

/** Rides planned for a day that has gone by. */
export const ridesMissed = (p: PlanProgress, today: string): PlannedRide[] =>
  ridesLeft(p).filter((r) => (p.days?.[r.key] ?? today) < today);

/**
 * Put every ride still to do on the chosen days of the week, from `from` on. A week of the plan stays
 * within one calendar week, so one that no longer fits in this week starts next Monday.
 */
export function layOut(p: PlanProgress, weekdays: number[], from: string): PlanProgress {
  const days = { ...p.days };
  let monday = mondayOf(from);
  for (const [i, w] of (planOf(p)?.weeks ?? []).entries()) {
    const left = w.rides.map((_, j) => rideKey(i, j)).filter((k) => isOpen(p, k));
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
  // Nothing goes on race day or after it.
  if (p.race && day >= p.race.date) return { ...p, skipped: [...(p.skipped ?? []), key] };
  const there = ridesLeft(p).find((r) => r.key !== key && p.days?.[r.key] === day);
  const moved = moveRide(p, key, day);
  return there ? putOff(moved, there.key, addDays(day, 1)) : moved;
}

/** Tick a ride by hand, or take the tick away. One done ahead of its day moves to today. */
export function tick(p: PlanProgress, key: string, today: string): PlanProgress {
  if (p.done.includes(key)) return { ...p, done: p.done.filter((k) => k !== key) };
  const done = { ...p, done: [...p.done, key], ...(p.skipped && { skipped: p.skipped.filter((k) => k !== key) }) };
  return (p.days?.[key] ?? today) > today ? moveRide(done, key, today) : done;
}

/**
 * Tick off a finished workout if this day, this calendar week or the first unfinished week of the plan asks for
 * it. Rides within a week may be done in any order. The calendar then shows it on the day it was done.
 */
export function afterWorkout(p: PlanProgress, workoutId: string, today = dayOf(new Date())): PlanProgress {
  const same = (r: PlannedRide) => r.workoutId === workoutId;
  const monday = mondayOf(today);
  const sunday = addDays(monday, 6);
  const on = (r: PlannedRide) => p.days?.[r.key] ?? '';
  const thisWeek = ridesLeft(p).filter((r) => same(r) && on(r) >= monday && on(r) <= sunday);
  const match = thisWeek.find((r) => on(r) === today) ?? thisWeek[0]
    // A race plan can begin long after it was made, and a ride before then is not part of it.
    ?? ridesThisWeek(p).find((r) => same(r) && !(p.race && on(r) > addDays(today, 7)));
  if (!match) return p;
  const done = { ...p, done: [...p.done, match.key] };
  return p.days ? moveRide(done, match.key, today) : done;
}
