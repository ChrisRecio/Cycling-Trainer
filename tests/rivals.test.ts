import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Course, type CourseFile } from '../src/shared/course';
import { CDA, CRR } from '../src/shared/physics';
import { raceEffort, RaceField } from '../src/shared/race';
import { entry, meetings, rivalOf, RIVALS, startList, STYLES, type Meeting, type RidesRaced } from '../src/shared/rivals';
import { cleanSeason, newSeason, seasonEntries, stageResults, standings } from '../src/shared/season';
import { bundled } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const all = RIVALS.map((r) => entry(r.name));
const race = (id: string, seed: number, entries = all) => {
  const course = new Course(bundled(id));
  return new RaceField({ course, start: 0, finish: course.lapLength, body, ftp: 220, drafting: false, level: 'even', riders: entries.length, seed, entries })
    .results({ seconds: 1e6, avgPower: 0 }).filter((r) => !r.you);
};
/** A ride with a race in it, where riders finish so many seconds after you. */
const raced = (day: number, gaps: Record<string, number>, o: Partial<RidesRaced> = {}, season?: { id: string; stage: number }): RidesRaced => ({
  id: `ride-${day}`, courseName: 'Test road', startedAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, demo: false,
  race: {
    level: 'even', riders: 2, seed: 1, entries: Object.keys(gaps).map((n) => entry(n)), ...(season && { season }),
    results: [{ name: 'You', seconds: 1000, wkg: 3, you: true }, ...Object.entries(gaps).map(([name, gap]) => ({ name, seconds: 1000 + gap, wkg: 3 }))].sort((a, b) => a.seconds - b.seconds),
  },
  ...o,
});
const met = (...gaps: number[]): Meeting[] => gaps.map((gap, i) => ({ rideId: String(i), courseName: '', startedAt: '', gap }));

describe('rivals', () => {
  it('are the same riders every time, each with a speciality', () => {
    expect(new Set(RIVALS.map((r) => r.name)).size).toBe(RIVALS.length);
    for (const s of STYLES) expect(RIVALS.filter((r) => r.style === s).length).toBeGreaterThan(5);
    for (const r of RIVALS) expect(r.riderKg >= r.style.kg[0] && r.riderKg <= r.style.kg[1]).toBe(true);
  });

  it('do well on roads that suit them', () => {
    const places = (id: string, style: string) => {
      const list = [1, 2, 3].flatMap((seed) => race(id, seed).flatMap((r, i) => (rivalOf(r.name)!.style.id === style ? [i + 1] : [])));
      return list.reduce((a, b) => a + b) / list.length;
    };
    expect(places('old-la-honda', 'climber')).toBeLessThan(places('old-la-honda', 'sprinter') - 5);
    expect(places('old-la-honda', 'climber')).toBeLessThan(places('old-la-honda', 'timeTrialist') - 5);
    expect(places('presque-isle', 'sprinter')).toBeLessThan(places('presque-isle', 'climber') - 5);
    expect(places('presque-isle', 'timeTrialist')).toBeLessThan(places('presque-isle', 'climber') - 5);
  });

  it('are about as strong as you in an even field', () => {
    const lake = new Course(bundled('presque-isle'));
    const f = new RaceField({ course: lake, start: 0, finish: lake.lapLength, body, ftp: 220, drafting: false, level: 'even', riders: 36, seed: 3, entries: all });
    const results = f.results({ seconds: 1e6, avgPower: 0 }).filter((r) => !r.you);
    const wkg = results.reduce((a, r) => a + r.wkg, 0) / results.length;
    expect(wkg / ((220 / 75) * raceEffort(results[18].seconds))).toBeGreaterThan(0.95);
    expect(wkg / ((220 / 75) * raceEffort(results[18].seconds))).toBeLessThan(1.07);
  });

  it('remember who won', () => {
    expect(entry('Maya')).toEqual({ name: 'Maya', ahead: 0, behind: 0, early: false, form: 0 });
    expect(entry('Maya', met(5, 9, -4))).toEqual({ name: 'Maya', ahead: 1, behind: 2, early: true, form: 0.02 });
    expect(entry('Maya', met(-5, 9)).early).toBe(false);
    expect(entry('Maya', met(-5, 9)).form).toBeLessThan(0);
    expect(entry('Maya', met(1, 1, 1, 1, 1, 1, 1)).form).toBe(0.03);
  });

  it('are met in finished races only, and not in try-outs or races from older versions', () => {
    const old = raced(3, { Maya: 5 });
    delete old.race!.entries;
    const rides = [raced(1, { Maya: 5, Jonas: -3 }), raced(2, { Maya: -8 }), old, raced(4, { Maya: 5 }, { demo: true })];
    const m = meetings(rides);
    expect(m.get('Maya')!.map((x) => x.gap)).toEqual([-8, 5]);
    expect(m.get('Jonas')).toHaveLength(1);
  });

  it('ride faster in better form, and go early after losing to you', () => {
    const time = (form: number) => race('mirror-lake', 4, [{ ...entry('Maya'), form }])[0].seconds;
    expect(time(0.03)).toBeLessThan(time(0));
    const course = new Course(bundled('mirror-lake'));
    const f = new RaceField({ course, start: 0, finish: course.lapLength, body, ftp: 220, drafting: false, level: 'even', riders: 1, seed: 4, entries: [{ ...entry('Freya'), early: true }] });
    while (f.bots[0].d < course.lapLength * 0.93) f.update(1);
    expect(f.attacks.length).toBeGreaterThan(0);
  });

  it('turn up again more often once you know them', () => {
    const rides = [1, 2, 3].map((d) => raced(d, { Maya: 5 }));
    const seen = (r: RidesRaced[]) => Array.from({ length: 200 }, (_, seed) => startList(10, r, seed)).filter((l) => l.some((e) => e.name === 'Maya')).length;
    expect(seen(rides)).toBeGreaterThan(seen([]) + 40);
    expect(seen(rides)).toBeLessThan(200);
  });
});

describe('a season', () => {
  const courses = fs.readdirSync('courses').map((f) => new Course(JSON.parse(fs.readFileSync(`courses/${f}`, 'utf8')) as CourseFile));
  const make = (seed: number) => newSeason(courses, (c) => c.lapLength / 8 + c.gainPerLap * 3, 'short', 'even', 14, [], seed, new Date('2026-12-01T10:00:00Z'));

  it('has six different races of about the wanted length, and always the same riders', () => {
    for (let seed = 0; seed < 20; seed++) {
      const s = make(seed);
      expect(new Set(s.stages.map((x) => x.courseId)).size).toBe(6);
      expect(s.riders).toHaveLength(14);
      for (const x of s.stages) {
        const c = courses.find((y) => y.file.id === x.courseId)!;
        expect(['flat', 'rolling', 'climb']).toContain(c.file.kind);
        expect(x.laps).toBeLessThanOrEqual(c.maxLaps);
      }
    }
    expect(cleanSeason(JSON.parse(JSON.stringify(make(1))))).toEqual(make(1));
    expect(cleanSeason({ id: 'x' } as never)).toBeNull();
  });

  it('adds up everyone\'s time, and counts the first finish of each race', () => {
    const s = { ...make(1), riders: ['Maya', 'Jonas'] };
    const rides = [
      raced(5, { Maya: -500, Jonas: 1 }, {}, { id: s.id, stage: 0 }), // ridden again later, so it does not count
      raced(2, { Maya: 10, Jonas: -30 }, {}, { id: s.id, stage: 0 }),
      raced(3, { Maya: -5, Jonas: 20 }, {}, { id: s.id, stage: 1 }),
      raced(4, { Maya: 90, Jonas: 90 }, {}, { id: 'another', stage: 2 }),
      raced(6, { Maya: 90, Jonas: 90 }, { demo: true }, { id: s.id, stage: 2 }),
    ];
    expect(stageResults(s, rides).map((r) => r?.place)).toEqual([2, 2, undefined, undefined, undefined, undefined]);
    expect(standings(s, rides).map((r) => [r.name, r.seconds, r.wins])).toEqual([['Jonas', 1990, 1], ['You', 2000, 0], ['Maya', 2005, 1]]);
    expect(seasonEntries(s, rides).map((e) => e.name)).toEqual(['Maya', 'Jonas']);
  });
});
