import type { Course } from './course';
import type { Segment } from './segments';

/** Part of a course to ride, in metres counted on through the laps. */
export interface Section { start: number; finish: number }

/** Nothing shorter is worth starting the trainer for. */
export const SHORTEST = 500;
const RUN_UP = 300; // metres of road before a climb
const RUN_OUT = 30; // so the climb's own time is taken before the ride's
const KM_PER_MI = 1.609344;

/** Ready-made parts of one lap: its last stretch in round numbers, and each climb with a run-up. */
export function sectionChoices(course: Course, segments: Segment[],
  imperial: boolean): (Section & { id: string; last?: number; climb?: string; /** Where the climb itself starts. */ at?: number })[] {
  const L = course.lapLength;
  const unit = imperial ? 1000 * KM_PER_MI : 1000;
  const lengths = imperial ? [3, 6, 12, 20, 30] : [5, 10, 20, 30, 50];
  return [
    ...lengths.filter((n) => n * unit < L * 0.8).map((n) => ({ id: `last-${n}`, last: n, start: L - n * unit, finish: L })),
    ...segments.filter((s) => s.kind === 'climb' && s.end - s.start < L * 0.8)
      .map((s) => ({ id: s.id, climb: s.name, at: s.start, start: Math.max(0, s.start - RUN_UP), finish: Math.min(L, s.end + RUN_OUT) })),
  ];
}

/** The stretch between two places picked in either order, kept on the road and long enough to ride. */
export function sectionBetween(a: number, b: number, end: number): Section {
  const start = Math.max(0, Math.min(a, b, end - SHORTEST));
  return { start, finish: Math.min(end, Math.max(a, b, start + SHORTEST)) };
}
