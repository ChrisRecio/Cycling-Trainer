import type { Course, CourseKind } from './course';
import { random } from './bots';
import { RACE_LEVELS, type RaceLevel } from './race';
import { entry, meetings, rivalOf, startList, type Entry, type RidesRaced } from './rivals';

export const SEASON_LENGTHS = [
  { id: 'short', name: 'About 20 minutes a race', seconds: 20 * 60 },
  { id: 'long', name: 'About 45 minutes a race', seconds: 45 * 60 },
] as const;
export type SeasonLength = (typeof SEASON_LENGTHS)[number]['id'];
const STAGES: CourseKind[] = ['flat', 'rolling', 'climb', 'rolling', 'climb', 'rolling'];

export interface Stage { courseId: string; courseName: string; laps: number }
/** The races and who rides them. Results are not kept here: they are read from the rides. */
export interface Season { id: string; startedAt: string; level: RaceLevel; riders: string[]; stages: Stage[] }

export interface Standing { name: string; you?: boolean; seconds: number; wins: number }
export interface StageResult { rideId: string; place: number; of: number; winner: string }

/** Six races on different routes, each with the number of laps that comes closest to the wanted time. */
export function newSeason(courses: readonly Course[], lapSeconds: (c: Course) => number, length: SeasonLength, level: RaceLevel,
  riders: number, rides: readonly RidesRaced[], seed: number, now = new Date()): Season {
  const rnd = random(seed);
  const { seconds } = SEASON_LENGTHS.find((l) => l.id === length)!;
  const options = courses.filter((c) => c.file.kind && STAGES.includes(c.file.kind)).map((c) => {
    const lap = lapSeconds(c);
    const laps = Math.min(c.maxLaps, Math.max(1, Math.round(seconds / lap)));
    // How far off the wanted time it is, with some chance in it so that seasons differ.
    return { c, laps, off: Math.abs(Math.log((laps * lap) / seconds)) + rnd() * 0.5 };
  }).sort((a, b) => a.off - b.off);
  const stages = STAGES.flatMap((kind) => {
    const i = Math.max(0, options.findIndex((o) => o.c.file.kind === kind));
    return options.splice(i, 1).map(({ c, laps }) => ({ courseId: c.file.id, courseName: c.file.name, laps }));
  });
  return { id: `season-${now.getTime()}`, startedAt: now.toISOString(), level,
    riders: startList(riders, rides, seed).map((e) => e.name), stages };
}

export const seasonEntries = (s: Season, rides: readonly RidesRaced[]): Entry[] => {
  const met = meetings(rides);
  return s.riders.map((name) => entry(name, met.get(name)));
};

/** The first finished ride of each race counts. */
export function stageResults(s: Season, rides: readonly RidesRaced[]): (StageResult | null)[] {
  return counted(s, rides).map((r) => {
    if (!r) return null;
    const { results } = r.race!;
    return { rideId: r.id, place: results!.findIndex((x) => x.you) + 1, of: results!.length, winner: results![0].name };
  });
}

function counted(s: Season, rides: readonly RidesRaced[]): (RidesRaced | undefined)[] {
  const mine = rides.filter((r) => !r.demo && r.race?.season?.id === s.id
    && r.race.results).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return s.stages.map((_, i) => mine.find((r) => r.race!.season!.stage === i));
}

/** Everyone's time over the races ridden so far, as in a stage race. */
export function standings(s: Season, rides: readonly RidesRaced[]): Standing[] {
  const total = new Map<string, Standing>();
  const done = counted(s, rides).filter((r) => !!r);
  for (const r of done) {
    r.race!.results!.forEach((x, i) => {
      const at = total.get(x.name) ?? { name: x.name, ...(x.you && { you: true }), seconds: 0, wins: 0 };
      total.set(x.name, { ...at, seconds: at.seconds + x.seconds, wins: at.wins + (i === 0 ? 1 : 0) });
    });
  }
  return [...total.values()].sort((a, b) => a.seconds - b.seconds);
}

/** A season read from a file, or nothing if it cannot be one. */
export function cleanSeason(s: Season | null | undefined): Season | null {
  if (!s || typeof s.id !== 'string' || typeof s.startedAt !== 'string' || !RACE_LEVELS.some((l) => l.id === s.level)) return null;
  if (!Array.isArray(s.riders) || !Array.isArray(s.stages)) return null;
  const riders = s.riders.filter((n) => typeof n === 'string' && rivalOf(n));
  const stages = s.stages.filter((x) => typeof x?.courseId === 'string' && Number.isInteger(x.laps) && x.laps > 0)
    .map(({ courseId, courseName, laps }) => ({ courseId, courseName: String(courseName), laps }));
  return riders.length && stages.length ? { id: s.id, startedAt: s.startedAt, level: s.level, riders, stages } : null;
}
