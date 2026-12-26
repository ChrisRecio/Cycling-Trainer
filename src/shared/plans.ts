export interface Plan {
  id: string;
  name: string;
  description: string;
  weeks: { focus: string; /** Workout ids, in the order to ride them. */ rides: string[] }[];
}

/** The plan being followed. There are no dates: the next ride is simply the first one not yet done. */
export interface PlanProgress { planId: string; done: string[] }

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
  return { planId: plan.id, done: keys.filter((k) => p!.done.includes(k)) };
}

export interface PlannedRide { key: string; week: number; workoutId: string }

/** Rides still to do in the first unfinished week; empty once the plan is finished. */
export function ridesThisWeek(p: PlanProgress): PlannedRide[] {
  for (const [i, w] of (planOf(p)?.weeks ?? []).entries()) {
    const left = w.rides.map((workoutId, j) => ({ key: rideKey(i, j), week: i, workoutId })).filter((r) => !p.done.includes(r.key));
    if (left.length) return left;
  }
  return [];
}

/** Tick off a finished workout if this week asks for it. Rides within a week may be done in any order. */
export function afterWorkout(p: PlanProgress, workoutId: string): PlanProgress {
  const match = ridesThisWeek(p).find((r) => r.workoutId === workoutId);
  return match ? { ...p, done: [...p.done, match.key] } : p;
}
