import type { WorkoutRecord } from './workout';
import { groupOf } from './workoutLibrary';
import { trainingHistory, trainingLoad, type HistoryRide } from './training';

export type SuggestRide = HistoryRide & { workout?: WorkoutRecord };
/** What to do today. No workout means resting is the suggestion. */
export interface Suggestion { workoutId: string | null; reason: string }

const DAY = 86400_000;
const HARD_CHOICES = ['sweet-spot-3x12', 'vo2-5x3', 'threshold-3x10', 'over-unders'];
const TEST_EVERY_DAYS = 42;

const isEasyWorkout = (id: string) => groupOf(id) === 'Easy and endurance';
const daysAgo = (iso: string, now: Date) => {
  const d = new Date(iso);
  return Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / DAY);
};

/** A ride to suit the last weeks. `planned` is the next ride of a training plan, which wins unless the rider needs rest. */
export function suggestRide(all: SuggestRide[], ftp: number, planned: { workoutId: string; plan: string } | null, now = new Date()): Suggestion {
  const rides = all.filter((r) => !r.demo && daysAgo(r.startedAt, now) >= 0);
  const load = (r: SuggestRide) => trainingLoad(r.seconds, r.stats.weightedPower, r.ftp ?? ftp);
  const hard = (r: SuggestRide) => load(r) >= 90 || (r.seconds >= 1200 && r.stats.weightedPower >= 0.85 * (r.ftp ?? ftp));
  const within = (days: number) => rides.filter((r) => daysAgo(r.startedAt, now) <= days);

  if (within(0).reduce((sum, r) => sum + load(r), 0) >= 20) return { workoutId: null, reason: 'You have ridden today. Rest now, so the work can sink in.' };

  const { fitness, fatigue } = trainingHistory(rides, ftp, now).trend.at(-1)!;
  if (fatigue >= 25 && fatigue > fitness * 1.6) {
    return { workoutId: 'recovery-30', reason: 'This last week was much harder than your usual. Ride easy or take the day off.' };
  }
  const hardYesterday = within(1).some(hard);
  if (planned && !(hardYesterday && !isEasyWorkout(planned.workoutId))) {
    return { workoutId: planned.workoutId, reason: `Next in your plan, ${planned.plan}.` };
  }
  if (hardYesterday) {
    return { workoutId: 'recovery-30', reason: planned ? 'Yesterday was hard, and so is the next ride of your plan. Leave a day between them.' : 'Yesterday was hard, so ride easy today.' };
  }
  if (within(28).length < 3) return { workoutId: 'endurance-45', reason: 'You have ridden little in the last four weeks, so build up gently.' };
  if (!rides.some((r) => r.workout?.ftpAfter !== undefined && daysAgo(r.startedAt, now) <= TEST_EVERY_DAYS)) {
    return { workoutId: 'ftp-ramp', reason: 'You are rested and have not tested your FTP for six weeks or more.' };
  }
  if (within(6).filter(hard).length >= 2) return { workoutId: 'endurance-60', reason: 'You already have two hard rides this week, so add easy time.' };
  // The kind of hard ride done longest ago, or never.
  const last = (id: string) => Math.max(-Infinity, ...rides.filter((r) => r.workout?.id === id).map((r) => Date.parse(r.startedAt)));
  const pick = HARD_CHOICES.reduce((a, b) => (last(b) < last(a) ? b : a));
  return { workoutId: pick, reason: 'You are rested, so today suits a hard ride.' };
}
