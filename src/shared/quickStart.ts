import type { Course } from './course';
import type { RaceLevel } from './race';
import type { RideSummary } from './rides';
import { Roads } from './roads';
import { SHORTEST } from './section';

/** Everything chosen on the Ride page for one ride. */
export interface RideSetup {
  course: Course;
  laps: number;
  start: number;
  /** Null for the end of the last lap. */
  finish: number | null;
  race: RaceLevel | '';
  /** Percent of FTP; 0 for no plan. */
  pacing: number;
  rehearse: boolean;
  /** On connected roads: the place to start in, and the way to set off. */
  place: number;
  way: number;
}

type PastRide = Pick<RideSummary, 'courseId' | 'laps' | 'startDistance' | 'finishDistance' | 'race' | 'pacing' | 'route' | 'workout'>;

/** How the last free ride was set up. Workouts and season races have their own pages. `rides` has the newest first. */
export function lastSetup(rides: PastRide[], courses: Course[]): RideSetup | null {
  const ride = rides.find((r) => !r.workout && !r.race?.season && courses.some((c) => c.file.id === r.courseId));
  if (!ride) return null;
  const course = courses.find((c) => c.file.id === ride.courseId)!;
  const laps = Math.max(1, Math.min(course.maxLaps, ride.laps ?? course.usualLaps));
  const end = course.lapLength * laps;
  // The route may have been imported again since, and be shorter now.
  const inside = course.endless || (ride.startDistance <= end - SHORTEST && (ride.finishDistance ?? 0) <= end);
  return {
    course, laps, start: inside && !course.endless ? ride.startDistance : 0,
      finish: (inside && !course.endless && ride.finishDistance) || null,
    race: ride.race?.level ?? '', pacing: ride.pacing?.effort ?? 0, rehearse: !!ride.pacing?.fuel,
    ...(course instanceof Roads ? setOffAs(course, ride.route) : { place: 0, way: 0 }),
  };
}

/** The place and the way a ride on connected roads set off from. */
function setOffAs(roads: Roads, route: PastRide['route']): { place: number; way: number } {
  const [id, from, to] = route?.[0] ?? [];
  if (id !== undefined) {
    const dir = to! >= from! ? 1 : -1;
    for (const [place, s] of roads.file.network!.starts.entries()) {
      const way = roads.arms(s.junction).findIndex((a) => roads.edges[a.edge].id === id && a.dir === dir);
      if (way >= 0) return { place, way };
    }
  }
  return { place: 0, way: 0 };
}

/** The courses ridden last, newest first. */
export function recentCourses(rides: Pick<RideSummary, 'courseId'>[], courses: Course[], most = 3): Course[] {
  const ids = [...new Set(rides.map((r) => r.courseId))];
  return ids.flatMap((id) => courses.find((c) => c.file.id === id) ?? []).slice(0, most);
}

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’']/g, '').replace(/[-–]/g, ' ').toLowerCase();
/** Whether every word is somewhere in the text, whatever the accents, hyphens and capitals. */
export function hasWords(text: string, words: string): boolean {
  const all = plain(text);
  return plain(words).split(/\s+/).every((w) => all.includes(w));
}
