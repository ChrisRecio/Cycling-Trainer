import { addDays, dateOf, mondayOf, planOf, rideKey, type Plan, type PlanProgress } from './plans';
import type { Suggestion } from './suggest';

/** Builds a plan backwards from a race: race week, lighter weeks before it, then as much training as fits. */

export type RaceKind = 'long' | 'half' | 'road';
export interface Race {
  name: string;
  date: string;
  kind: RaceKind;
  /** The Monday of the plan's first week. Weeks of a race plan never move, because the race does not. */
  start: string;
}

export const RACE_KINDS: Record<RaceKind, string> = {
  long: 'Full-distance triathlon', half: 'Half-distance triathlon', road: 'Road race, time trial or gran fondo',
};
export const RACE_PLAN = 'race';
/** Weeks a plan may have, race week included. */
export const RACE_WEEKS = { min: 3, max: 30 };

type Week = Plan['weeks'][number];
const week = (focus: string, ...rides: string[]): Week => ({ focus, rides });

/** Weeks of each phase, from easier to harder. */
const PHASES: Record<RaceKind, { base: Week[]; build: Week[]; race: Week[]; taper: Week[] }> = {
  long: {
    base: [
      week('Base', 'tempo-3x8', 'endurance-45', 'endurance-75'),
      week('Base', 'sweet-spot-3x10', 'endurance-60', 'endurance-90'),
      week('Base', 'sweet-spot-3x12', 'endurance-60', 'endurance-90'),
      week('Base', 'tempo-2x20', 'endurance-60', 'endurance-120'),
    ],
    build: [
      week('Strength', 'sweet-spot-3x15', 'endurance-60', 'long-course-4x15'),
      week('Strength', 'threshold-3x10', 'endurance-60', 'long-course-4x15'),
      week('Strength', 'over-unders', 'endurance-60', 'long-course-3x25'),
      week('Strength', 'threshold-2x20', 'endurance-60', 'long-course-3x25'),
    ],
    race: [
      week('Race effort', 'sweet-spot-2x20', 'endurance-60', 'long-course-3x25'),
      week('Race effort', 'long-course-hills', 'endurance-60', 'long-course-3x35'),
      week('Race effort', 'sweet-spot-2x20', 'endurance-60', 'long-course-3x35'),
    ],
    taper: [week('Lighter', 'sweet-spot-3x10', 'endurance-45', 'long-course-4x15'),
      week('Lighter still', 'tempo-3x8', 'recovery-30', 'endurance-60')],
  },
  half: {
    base: [
      week('Base', 'tempo-3x8', 'endurance-45', 'endurance-60'),
      week('Base', 'sweet-spot-3x10', 'endurance-60', 'endurance-75'),
      week('Base', 'sweet-spot-3x12', 'endurance-60', 'endurance-90'),
    ],
    build: [
      week('Strength', 'sweet-spot-3x15', 'endurance-60', 'endurance-90'),
      week('Strength', 'threshold-3x10', 'endurance-60', 'tempo-2x20'),
      week('Strength', 'over-unders', 'endurance-60', 'endurance-90'),
      week('Strength', 'threshold-2x20', 'endurance-60', 'tempo-2x20'),
    ],
    race: [
      week('Race effort', 'sweet-spot-2x20', 'endurance-60', 'half-distance-3x20'),
      week('Race effort', 'threshold-4x8', 'endurance-60', 'half-distance-3x20'),
    ],
    taper: [week('Lighter', 'sweet-spot-3x10', 'recovery-30', 'endurance-60')],
  },
  road: {
    base: [
      week('Base', 'tempo-3x8', 'endurance-45', 'endurance-60'),
      week('Base', 'sweet-spot-3x10', 'endurance-60', 'endurance-75'),
      week('Base', 'sweet-spot-3x12', 'endurance-60', 'endurance-90'),
    ],
    build: [
      week('Threshold', 'threshold-3x10', 'endurance-60', 'endurance-90'),
      week('Threshold', 'over-unders', 'endurance-60', 'sweet-spot-3x15'),
      week('Threshold', 'threshold-2x20', 'endurance-60', 'endurance-90'),
    ],
    race: [
      week('Above threshold', 'vo2-5x3', 'endurance-60', 'climb-repeats'),
      week('Above threshold', 'forty-twenties', 'endurance-60', 'threshold-4x8'),
      week('Above threshold', 'vo2-4x4', 'endurance-60', 'climb-repeats'),
    ],
    taper: [week('Lighter', 'vo2-8x1', 'recovery-30', 'endurance-60')],
  },
};
const EASY_WEEK = week('Easy week and test', 'recovery-30', 'endurance-45', 'ftp-ramp');

/** `n` of these weeks in order, spread evenly from first to last. A single one is the first: little time is no reason to start hard. */
const pick = (from: Week[], n: number): Week[] =>
  Array.from({ length: n }, (_, i) => from[n === 1 ? 0 : Math.round((i * (from.length - 1)) / (n - 1))]);

/** The first Monday a plan can start on: this week's if all its riding days are still ahead. */
const firstMonday = (weekdays: number[], today: string): string => {
  const monday = mondayOf(today);
  return addDays(monday, Math.min(...weekdays)) >= today ? monday : addDays(monday, 7);
};
const daysBetween = (a: string, b: string) => Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86400_000);

/** Weeks from the first possible start to the race, race week included. */
export const weeksUntil = (date: string, weekdays: number[], today: string): number =>
  Math.floor(daysBetween(firstMonday(weekdays, today), date) / 7) + 1;

/** The plan for a race, or null when there is too little time. `tested` says the FTP is recent enough to skip a first test. */
export function buildRacePlan(race: Omit<Race, 'start'>, weekdays: number[], today: string, tested: boolean): PlanProgress | null {
  const total = Math.min(RACE_WEEKS.max, weeksUntil(race.date, weekdays, today));
  if (total < RACE_WEEKS.min) return null;
  const phases = PHASES[race.kind];
  const before = total - 1;
  const taper = Math.min(phases.taper.length, before >= 8 ? 2 : 1);
  const training = before - taper;

  // Every fourth week is easy, counted back from the lighter weeks so the last hard week leads into them.
  const easy = (i: number) => i > 0 && (training - 1 - i) % 4 === 3;
  const hard = Array.from({ length: training }, (_, i) => i).filter((i) => !easy(i)).length;
  const last = Math.min(phases.race.length, Math.max(1, Math.round(hard * 0.25)));
  const middle = Math.round((hard - last) * 0.45);
  const weeks = [...pick(phases.base, hard - last - middle), ...pick(phases.build, middle), ...pick(phases.race, last)];
  const plan: Week[] = Array.from({ length: training }, (_, i) => (easy(i) ? EASY_WEEK : weeks.shift()!));
  if (!tested && training > 1) plan[0] = { focus: `Test and ${plan[0].focus.toLowerCase()}`,
    rides: ['ftp-ramp', ...plan[0].rides.slice(1)] };
  plan.push(...phases.taper.slice(-taper));

  const monday = mondayOf(race.date);
  // A race early in the week leaves no room for the easy ride.
  plan.push(week('Race week', ...(addDays(race.date, -4) >= monday ? ['endurance-45'] : []), 'openers'));
  const start = addDays(monday, -7 * before);
  return layOutRace({ planId: RACE_PLAN, done: [], race: { ...race, start }, weeks: structuredClone(plan) }, weekdays, today);
}

/** Put rides still to do on the chosen days, each in its own week. Race week is fixed around the race. */
export function layOutRace(p: PlanProgress, weekdays: number[], today: string): PlanProgress {
  const { date, start } = p.race!;
  const { weeks } = planOf(p)!;
  const days = { ...p.days };
  /** Rides that found no day before the race, or whose week has gone by. */
  const lost: string[] = [];
  const open = (key: string) => !p.done.includes(key) && !p.skipped?.includes(key);
  weeks.forEach((w, i) => {
    const raceWeek = i === weeks.length - 1;
    const left = w.rides.map((_, j) => rideKey(i, j)).filter(open);
    if (raceWeek) {
      w.rides.forEach((_, j) => { if (left.includes(rideKey(i, j))) days[rideKey(i, j)] = addDays(date,
        j === w.rides.length - 1 ? -1 : -4); });
      return;
    }
    const taken = w.rides.map((_, j) => rideKey(i, j)).filter((k) => p.done.includes(k)).map((k) => days[k]);
    const free = [...weekdays].sort().map((d) => addDays(start, i * 7 + d)).filter((d) => d >= today && d < addDays(date, -1)
      && !taken.includes(d));
    // With fewer days than rides, the last rides of the week keep their place: the long one matters most.
    const kept = free.length < left.length ? left.slice(left.length - free.length) : left;
    kept.forEach((k, n) => { days[k] = free[n]; });
    lost.push(...left.filter((k) => !kept.includes(k)));
  });
  return { ...p, weekdays: [...weekdays].sort(), days, skipped: [...(p.skipped ?? []), ...lost] };
}

/** On race day and in the week after it, training advice makes way for the race. */
export function aroundRace(race: Race | undefined, today: string): Suggestion | null {
  if (!race || today < race.date || today > addDays(race.date, 7)) return null;
  const name = race.name || 'your race';
  return today === race.date ? { workoutId: null, reason: `It is race day: ${name}. Have a good one.` }
    : { workoutId: 'recovery-30', reason: `Recover from ${name}. Ride easy or not at all this week.` };
}
