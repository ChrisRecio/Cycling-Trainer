import { describe, expect, it } from 'vitest';
import { Announcer, cleanVoice, CUES, sayDistance, sayPlace, sayTime, type Cue } from '../src/shared/cues';
import { Course, type CourseFile } from '../src/shared/course';
import { CDA, CRR } from '../src/shared/physics';
import { Ghost } from '../src/shared/rides';
import { Roads, Trail } from '../src/shared/roads';
import { RideSession, type SessionOptions } from '../src/shared/session';
import { WorkoutRun, type Step } from '../src/shared/workout';
import { bundled, straight } from './helpers';

const session = (course: Course, o: Partial<SessionOptions> = {}) => new RideSession({
  course, header: { id: 'ride-1', courseId: course.file.id, courseName: course.file.name, startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false },
  body: { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR }, laps: 1, botCount: 0, ftp: 200, ghost: null, seed: 7, ...o,
});
/** Rides on as the ride screen does, and gives back what was said and when. */
const ride = (s: RideSession, until: () => boolean, o: { power?: number; imperial?: boolean; announcer?: Announcer } = {}) => {
  const announcer = o.announcer ?? new Announcer(s, !!o.imperial);
  const said: (Cue & { t: number; d: number })[] = [];
  const say = (cues: Cue[]) => said.push(...cues.map((c) => ({ ...c, t: s.time, d: s.distance })));
  for (let i = 0; i < 200_000 && !until() && !s.finished; i++) {
    const best = 100;
    const effort = s.tick(0.1, { power: o.power ?? 220, cadence: 85, hr: 140 });
    if (effort) say(announcer.effort(s.timer.segments.find((x) => x.id === effort.segmentId)!, effort.seconds, best));
    for (const e of s.workoutEvents.splice(0)) say(announcer.event(e));
    say(announcer.update());
  }
  return said;
};
const texts = (said: Cue[], kind?: string) => said.filter((c) => !kind || c.kind === kind).map((c) => c.text);
const flat = (length = 9000) => straight(length, () => 100);

describe('words', () => {
  it('are written to be heard', () => {
    expect([30, 60, 61, 192, 3600, 3725].map(sayTime)).toEqual(['30 seconds', '1 minute', '1 minute 1 second', '3 minutes 12 seconds', '1 hour', '1 hour 2 minutes 5 seconds']);
    expect([42, 304, 999, 2430].map((m) => sayDistance(m, false))).toEqual(['40 metres', '300 metres', '1 kilometre', '2.4 kilometres']);
    expect([42, 304, 1609, 2430].map((m) => sayDistance(m, true))).toEqual(['150 feet', '1000 feet', '1 mile', '1.5 miles']);
    expect([1, 2, 3, 11, 22].map(sayPlace)).toEqual(['1st', '2nd', '3rd', '11th', '22nd']);
  });
});

describe('spoken cues', () => {
  it('say each step of a workout before it starts, once', () => {
    const steps: Step[] = [
      { kind: 'warmup', seconds: 60, from: { unit: 'watts', value: 100 }, to: { unit: 'watts', value: 150 } },
      { kind: 'intervals', repeat: 2, on: { seconds: 30, target: { unit: 'watts', value: 240 } }, off: { seconds: 10, target: { unit: 'watts', value: 110 } } },
    ];
    const s = session(flat(), { workout: new WorkoutRun({ id: 'w', name: 'W', description: '', steps }, 200) });
    const said = ride(s, () => s.time > 160);
    expect(texts(said)).toEqual([
      'Warm-up. 1 minute, 100 to 150 watts.', 'Next: Interval 1 of 2. 30 seconds, 240 watts.', 'Next: Recover. 10 seconds, 110 watts.',
      'Interval 2 of 2. 30 seconds, 240 watts.', 'Next: Recover. 10 seconds, 110 watts.', 'Workout complete.',
    ]);
    expect(said[1].t).toBeCloseTo(50, 0);
  });

  it('say the step you skipped to', () => {
    const steps: Step[] = [{ kind: 'steady', seconds: 300, target: { unit: 'watts', value: 150 } }, { kind: 'free', seconds: 60 }];
    const s = session(flat(), { workout: new WorkoutRun({ id: 'w', name: 'W', description: '', steps }, 200) });
    const announcer = new Announcer(s, false);
    ride(s, () => s.time > 20, { announcer });
    s.workout!.skip();
    expect(texts(ride(s, () => s.time > 25, { announcer }))).toEqual(['Free riding. 1 minute, your own effort.']);
  });

  const hill = () => straight(9000, (d) => 100 + 0.05 * Math.min(3000, Math.max(0, d - 2000)));
  it('say how far, long and steep a climb is, when the top is near, and the time', () => {
    const s = session(hill());
    const said = ride(s, () => s.distance > 5500).filter((c) => c.kind === 'climbs' && !/Sprint/.test(c.text));
    expect(said[0].text).toMatch(/^Climb in (2[5-9]|3[0-2])0 metres\. (3|2\.9) kilometres at (5|4\.9) percent\.$/);
    expect(said[0].d).toBeLessThan(1750);
    expect(said[1].text).toBe('1 kilometre to the top.');
    expect(said[2].text).toMatch(/^Climb done in 1\d minutes.* off your best\.$/);
    expect(said).toHaveLength(3);
  });

  it('leave climbs out while the trainer holds a workout', () => {
    const steps: Step[] = [{ kind: 'steady', seconds: 3600, target: { unit: 'watts', value: 220 } }];
    const s = session(hill(), { workout: new WorkoutRun({ id: 'w', name: 'W', description: '', steps }, 200) });
    expect(texts(ride(s, () => s.distance > 5500), 'climbs')).toEqual([]);
  });

  it('say your place and the gaps in a race, without a stream of news', () => {
    const s = session(flat(20000), { race: { level: 'even', riders: 14, seed: 3 } });
    const said = ride(s, () => !!s.crossed && s.time > s.crossed.time + 5, { power: 200 }).filter((c) => c.kind === 'race');
    expect(said.length).toBeGreaterThan(4);
    expect(said.length).toBeLessThan(s.time / 45);
    expect(said.at(-1)!.text).toBe(`You finished ${sayPlace(s.place!)} in ${sayTime(s.crossed!.time)}.`);
    expect(said.at(-2)!.text).toMatch(/^1 kilometre to go\. You are \d+\w\w of 15\. /);
    for (const c of said.slice(0, -2)) expect(c.text).toMatch(/^(You are \d+\w\w of 15|(Up|Down) to \d+\w\w)\. (\w.* is (just|.*seconds?) (ahead|behind)\.)/);
    for (let i = 1; i < said.length - 2; i++) expect(said[i].t - said[i - 1].t).toBeGreaterThanOrEqual(45);
  });

  it('say how far off your past ride you are', () => {
    const before = session(flat());
    ride(before, () => !!before.crossed, { power: 180 });
    const s = session(flat(), { ghost: new Ghost(before.toRide(), 0) });
    expect(texts(ride(s, () => s.time > 310, { power: 240 }), 'race')).toEqual([expect.stringMatching(/^\d+ seconds ahead of your past ride\.$/)]);
  });

  it('say the ways at a junction and the one you take', () => {
    const roads = new Roads(bundled('lake-placid-roads') as CourseFile);
    const s = session(Trail.from(roads, { edge: 0, dir: 1 }));
    const said = texts(ride(s, () => s.time > 1300), 'junctions');
    expect(said.slice(0, 3)).toEqual([
      expect.stringMatching(/^Junction in 4\d0 metres\. You are going left, Saranac Avenue\. Or right, Mirror Lake Drive\.$/), 'Turning left, Saranac Avenue.',
      expect.stringMatching(/^Junction in \d+ metres\. You are going straight on, Old Military Road\. Or left, Station Street\.$/), // and nothing more on the way through
    ]);
    expect(said[3]).toMatch(/^Junction in /);
  });

  it('name the town when both ways have the same road name', () => {
    const roads = new Roads(bundled('mont-tremblant-roads') as CourseFile);
    const s = session(Trail.from(roads, { edge: roads.edges.findIndex((e) => e.id === 'station'), dir: 1 }));
    expect(texts(ride(s, () => s.time > 2400), 'junctions').slice(0, 2)).toEqual([
      expect.stringMatching(/You are going right, Chemin du Village towards Saint-Jovite\. Or left, Chemin du Village towards Mont-Tremblant\.$/), 'Turning right, Chemin du Village towards Saint-Jovite.',
    ]);
  });

  it('use miles when you do', () => {
    const s = session(flat(5000));
    expect(texts(ride(s, () => !!s.crossed, { imperial: true }), 'race')[0]).toBe('1 mile to go.');
  });
});

describe('voice settings', () => {
  it('are put right when a file holds nonsense', () => {
    expect(cleanVoice(undefined)).toEqual({ loudness: 0.8, name: '', off: [] });
    expect(cleanVoice({ loudness: 7, name: 3 as never, off: ['race', 'cheese' as never] })).toEqual({ loudness: 1, name: '', off: ['race'] });
    expect(CUES.length).toBeGreaterThan(3);
  });
});
