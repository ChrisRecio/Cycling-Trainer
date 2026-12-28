import type { Course, CourseKind } from './course';

/** The groups that routes are listed in, in order. */
export const GROUPS: [CourseKind | undefined, string][] = [
  [undefined, 'Your own routes'], ['roads', 'Choose your way'], ['race', 'Race courses'], ['flat', 'Flat'], ['rolling', 'Rolling'],
    ['climb', 'Climbs'],
];

/** Which group a course belongs to, counted from the top. */
export const rank = (c: Course): number => GROUPS.findIndex(([kind]) => kind === c.file.kind);
