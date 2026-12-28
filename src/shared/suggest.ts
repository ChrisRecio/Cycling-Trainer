import type { WorkoutRecord } from './workout';
import { addDays, dateOf, dayOf } from './plans';
import { groupOf, LIBRARY } from './workoutLibrary';
import { trainingHistory, trainingLoad, type HistoryRide } from './training';

export type SuggestRide = HistoryRide & { workout?: WorkoutRecord };
/** What to do today. No workout means resting is the suggestion. */
export interface Suggestion {
  workoutId: string | null;
  reason: string;
  /** The plan's ride is too much for today, so offer to move it to tomorrow. */
  putOff?: boolean;
}
/** The next ride of a training plan. `day` is missing when the plan has no days. */
export interface NextPlanned { workoutId: string; plan: string; day?: string }

const DAY = 86400_000;
const HARD_CHOICES = ['sweet-spot-3x12', 'vo2-5x3', 'threshold-3x10', 'over-unders'];
const TEST_EVERY_DAYS = 42;

export const isEasyWorkout = (id: string) => groupOf(id) === 'Easy and endurance';
/** Far more done lately than the body is used to. */
export const isTired = (fitness: number, fatigue: number) => fatigue >= 25 && fatigue > fitness * 1.6;
export const daysAgo = (iso: string, now: Date) => {
  const d = new Date(iso);
  return Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / DAY);
};

/** "today", "Thursday", or a date when it is further off. */
function nameOf(day: string, today: string): string {
  if (day === addDays(today, 1)) return 'tomorrow';
  const near = day > addDays(today, -7) && day < addDays(today, 7);
  return `on ${dateOf(day).toLocaleDateString(undefined, near ? { weekday: 'long' } : { day: 'numeric', month: 'long' })}`;
}

/** A ride to suit the last weeks. `planned` is the next ride of a training plan, which wins unless the rider needs rest. */
export function suggestRide(all: SuggestRide[], ftp: number, planned: NextPlanned | null, now = new Date()): Suggestion {
  const rides = all.filter((r) => !r.demo && daysAgo(r.startedAt, now) >= 0);
  const load = (r: SuggestRide) => trainingLoad(r.seconds, r.stats.weightedPower, r.ftp ?? ftp);
  const hard = (r: SuggestRide) => load(r) >= 90 || (r.seconds >= 1200 && r.stats.weightedPower >= 0.85 * (r.ftp ?? ftp));
  const within = (days: number) => rides.filter((r) => daysAgo(r.startedAt, now) <= days);

  if (within(0).reduce((sum, r) => sum + load(r), 0) >= 20) return { workoutId: null,
    reason: 'You have ridden today. Rest now, so the work can sink in.' };

  const { fitness, fatigue } = trainingHistory(rides, ftp, now).trend.at(-1)!;
  if (isTired(fitness, fatigue)) {
    return { workoutId: 'recovery-30', reason: 'This last week was much harder than your usual. Ride easy or take the day off.' };
  }
  const today = dayOf(now);
  const name = LIBRARY.find((w) => w.id === planned?.workoutId)?.name;
  if (planned?.day && planned.day > today) {
    return { workoutId: null, reason: `No ride is planned for today. Next in your plan is ${name} ${nameOf(planned.day, today)}.` };
  }
  const hardOn = (n: number) => rides.some((r) => daysAgo(r.startedAt, now) === n && hard(r));
  const [yesterday, dayBefore] = [hardOn(1), hardOn(2)];
  if (planned && (isEasyWorkout(planned.workoutId) || !yesterday)) {
    const late = planned.day && planned.day < today ? ` It was planned ${nameOf(planned.day, today).replace('on ', 'for ')}.` : '';
    return { workoutId: planned.workoutId, reason: `Next in your plan, ${planned.plan}.${late}` };
  }
  if (yesterday) {
    return {
      // Two hard days in a row ask for more rest than one.
      workoutId: dayBefore ? 'recovery-30' : 'endurance-45',
      reason: `${dayBefore ? 'The last two days were hard' : 'Yesterday was hard'}, so ride easy today.${planned
        ? ` ${name}, the next ride of your plan, is better after an easy day.` : ''}`,
      ...(planned?.day && { putOff: true }),
    };
  }
  if (within(28).length < 3) return { workoutId: 'endurance-45',
    reason: 'You have ridden little in the last four weeks, so build up gently.' };
  if (!rides.some((r) => r.workout?.ftpAfter !== undefined && daysAgo(r.startedAt, now) <= TEST_EVERY_DAYS)) {
    return { workoutId: 'ftp-ramp', reason: 'You are rested and have not tested your FTP for six weeks or more.' };
  }
  if (within(6).filter(hard).length >= 2) return { workoutId: 'endurance-60',
    reason: 'You already have two hard rides this week, so add easy time.' };
  // The kind of hard ride done longest ago, or never.
  const last = (id: string) => Math.max(-Infinity, ...rides.filter((r) => r.workout?.id === id).map((r) => Date.parse(r.startedAt)));
  const pick = HARD_CHOICES.reduce((a, b) => (last(b) < last(a) ? b : a));
  return { workoutId: pick, reason: 'You are rested, so today suits a hard ride.' };
}
