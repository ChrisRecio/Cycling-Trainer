import { addDays, dayOf, layOut, mondayOf, moveRide, planOf, ridesLeft, ridesMissed, USUAL_WEEKDAYS, type PlannedRide,
  type PlanProgress } from './plans';
import { daysAgo, isEasyWorkout, isTired, type SuggestRide } from './suggest';
import { trainingHistory } from './training';
import { LIBRARY } from './workoutLibrary';

/** Changes a plan when rides were missed or were too hard. It only proposes: the rider decides. */

export interface Adjustment {
  /** What brought it about, so that the same thing is not brought up twice. */
  cause: string;
  reason: string;
  next: PlanProgress;
  changes: Change[];
}
export interface Change {
  workoutId: string;
  day: string;
  to: { kind: 'moved'; day: string } | { kind: 'swapped'; workoutId: string } | { kind: 'left out' };
}

/** The next easier workout of the same sort. */
const EASIER: Record<string, string> = {
  'endurance-120': 'endurance-90', 'endurance-90': 'endurance-60', 'endurance-75': 'endurance-60', 'endurance-60': 'endurance-45',
    'endurance-45': 'recovery-30',
  'tempo-3x8': 'endurance-45', 'tempo-2x20': 'tempo-3x8', 'half-distance-3x20': 'tempo-2x20',
  'long-course-4x15': 'endurance-75', 'long-course-hills': 'long-course-4x15', 'long-course-3x25': 'long-course-4x15',
    'long-course-3x35': 'long-course-3x25',
  'sweet-spot-4x8': 'tempo-3x8', 'sweet-spot-3x10': 'sweet-spot-4x8', 'sweet-spot-3x12': 'sweet-spot-3x10',
    'sweet-spot-3x15': 'sweet-spot-3x12', 'sweet-spot-2x20': 'sweet-spot-3x12',
  'threshold-3x10': 'sweet-spot-3x12', 'threshold-4x8': 'threshold-3x10', 'threshold-2x20': 'threshold-3x10',
    'over-unders': 'sweet-spot-3x12', 'climb-repeats': 'threshold-3x10',
  'vo2-8x1': 'sweet-spot-4x8', 'vo2-5x3': 'vo2-8x1', 'vo2-4x4': 'vo2-5x3', 'thirty-thirties': 'vo2-8x1', 'forty-twenties': 'vo2-8x1',
};
export const easierThan = (id: string): string | undefined => EASIER[id];

/** Easy by power, but worth catching up on for their length. */
const LONG_RIDES = ['endurance-75', 'endurance-90', 'endurance-120'];
const RECENT_DAYS = 7;
const AGAIN_DAYS = 21;
const LONG_BREAK_DAYS = 10;

/** Fell short of the target in a third or more of the hard steps. */
export function wasTooHard(r: SuggestRide): { missed: number; of: number } | null {
  const w = r.workout;
  if (r.demo || !w || w.test) return null;
  const hard = (w.steps ?? []).filter((s) => s.asked !== null && s.asked >= 0.75 * w.ftpBefore);
  const missed = hard.filter((s) => s.average < 0.93 * s.asked!).length;
  return hard.length && missed / hard.length >= 1 / 3 ? { missed, of: hard.length } : null;
}

/** Give these rides an easier workout, where there is one. */
function ease(p: PlanProgress, rides: PlannedRide[]): PlanProgress {
  const weeks = structuredClone(planOf(p)!.weeks);
  for (const r of rides) {
    const at = weeks[r.week].rides;
    const j = Number(r.key.split('.')[1]) - 1;
    at[j] = EASIER[at[j]] ?? at[j];
  }
  return { ...p, weeks };
}
const upTo = (p: PlanProgress, today: string, days: number) =>
  ridesLeft(p).filter((r) => p.days![r.key] >= today && p.days![r.key] < addDays(today, days));

export function adapt(p: PlanProgress, all: SuggestRide[], ftp: number, now = new Date()): Adjustment | null {
  if (!p.days || !ridesLeft(p).length) return null;
  const today = dayOf(now);
  if (p.race && today >= p.race.date) return null;
  const rides = all.filter((r) => !r.demo && daysAgo(r.startedAt, now) >= 0);
  const propose = (cause: string, reason: string, next: PlanProgress): Adjustment | null => {
    if (p.settled?.includes(cause)) return null;
    const changes = changesBetween(p, next);
    return changes.length ? { cause, reason, next: settle(next, cause), changes } : null;
  };

  const missed = ridesMissed(p, today);
  if (missed.length) {
    const away = Math.min(...rides.map((r) => daysAgo(r.startedAt, now)), Infinity);
    const long = away >= LONG_BREAK_DAYS;
    const from = away === 0 ? addDays(today, 1) : today; // one ride a day is enough
    const moved = p.race ? catchUp(p, missed, today, from) : layOut(p, p.weekdays ?? USUAL_WEEKDAYS, from);
    const next = long ? ease(moved, upTo(moved, today, 7)) : moved;
    const what = missed.length === 1 ? `${nameOf(missed[0].workoutId)} was not ridden.` : `${missed.length} rides were not ridden.`;
    const found = propose(`missed ${missed.map((r) => `${r.key} on ${p.days![r.key]}`).join()}`,
      `${what}${long ? ' After a break it is better to start again gently.' : p.race
      ? ' The race stays where it is, so the plan makes the most of the days left.' : ''}`, next);
    if (found) return found;
  }

  const struggles = rides.flatMap((r) => { const s = wasTooHard(r); return s && daysAgo(r.startedAt, now) <= AGAIN_DAYS
    ? [{ r, ...s }] : []; })
    .sort((a, b) => b.r.startedAt.localeCompare(a.r.startedAt));
  const latest = struggles[0];
  if (latest && daysAgo(latest.r.startedAt, now) <= RECENT_DAYS) {
    const ahead = upTo(p, today, 14).filter((r) => !isEasyWorkout(r.workoutId) && EASIER[r.workoutId]);
    const again = struggles.length > 1;
    const found = propose(`hard ${latest.r.startedAt}`,
      `You fell short of the target in ${latest.missed} of ${latest.of} hard steps of ${latest.r.workout!.name}.${again
        ? ' It was not the first time, so your FTP may be set too high. A test will tell.' : ''}`,
      ease(p, ahead.slice(0, again ? 3 : 1)));
    if (found) return found;
  }

  const { fitness, fatigue } = trainingHistory(rides, ftp, now).trend.at(-1)!;
  if (isTired(fitness, fatigue)) {
    return propose(`tired ${mondayOf(today)}`, 'You have done much more than usual lately, so the next days could be easier.',
      ease(p, upTo(p, today, 5)));
  }
  return null;
}

/** Remember that something has been dealt with, whichever way the rider chose. */
export const settle = (p: PlanProgress, cause: string): PlanProgress => ({ ...p, settled: [...(p.settled ?? []), cause].slice(-30) });

/** The most useful ride missed this week moves to a free day of it; the others are left out. */
function catchUp(p: PlanProgress, missed: PlannedRide[], today: string, from: string): PlanProgress {
  const days = p.days!;
  const sunday = addDays(mondayOf(today), 6);
  const others = Object.entries(days).filter(([k]) => !missed.some((m) => m.key === k) && !p.skipped?.includes(k));
  const idOf = (key: string) => { const [w, j] = key.split('.').map(Number); return planOf(p)!.weeks[w - 1].rides[j - 1]; };
  const best = missed.filter((r) => days[r.key] >= mondayOf(today)
    && (LONG_RIDES.includes(r.workoutId) || !isEasyWorkout(r.workoutId))).at(-1);
  let spot: string | undefined;
  for (let d = from; best && !spot && d <= sunday && d < addDays(p.race!.date, -1); d = addDays(d, 1)) {
    const near = (n: number) => others.some(([k, on]) => on === addDays(d, n) && !isEasyWorkout(idOf(k)));
    if (!others.some(([, on]) => on === d) && !near(-1) && !near(1)) spot = d;
  }
  const out = missed.filter((r) => !spot || r !== best).map((r) => r.key);
  const next = { ...p, skipped: [...(p.skipped ?? []), ...out] };
  return spot ? moveRide(next, best!.key, spot) : next;
}

const nameOf = (id: string) => LIBRARY.find((w) => w.id === id)?.name ?? id;

function changesBetween(a: PlanProgress, b: PlanProgress): Change[] {
  const after = new Map(ridesLeft(b).map((r) => [r.key, r]));
  return ridesLeft(a).flatMap((r): Change[] => {
    const next = after.get(r.key);
    const about = { workoutId: r.workoutId, day: a.days![r.key] };
    if (!next) return [{ ...about, to: { kind: 'left out' } }];
    return [
      ...(b.days![r.key] !== about.day ? [{ ...about, to: { kind: 'moved' as const, day: b.days![r.key] } }] : []),
      ...(next.workoutId !== r.workoutId
        ? [{ workoutId: r.workoutId, day: b.days![r.key], to: { kind: 'swapped' as const, workoutId: next.workoutId } }] : []),
    ];
  });
}
