import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { levelled } from '../src/renderer/world/level';
import { Announcer } from '../src/shared/cues';
import { Course, haversine } from '../src/shared/course';
import { drawnCourse, drawnPoints, type LonLat } from '../src/shared/drawn';
import { CDA, CRR } from '../src/shared/physics';
import { Ghost, type RideHeader } from '../src/shared/rides';
import { asRidden, Roads, Trail } from '../src/shared/roads';
import { startList } from '../src/shared/rivals';
import { RideSession, type SessionOptions } from '../src/shared/session';
import { WorkoutRun } from '../src/shared/workout';
import { parseWorkoutFile } from '../src/shared/workoutFiles';
import { bundled, straight } from './helpers';

/** Features that work alone and once went wrong together. */

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const header = (o: Partial<RideHeader> = {}): RideHeader => ({
  id: 'ride-1', courseId: 'test', courseName: 'Test road', startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false, laps: 1, ftp: 200, ...o,
});
const session = (course: Course, o: Partial<SessionOptions> = {}) => new RideSession({
  course, header: header(), body, laps: 1, botCount: 0, ftp: 200, ghost: null, seed: 7, ...o,
});
const go = (s: RideSession, seconds: number, power = 220) => { for (let i = 0; i < seconds * 10 && !s.finished; i++) s.tick(0.1, { power, cadence: 85, hr: 140 }); };
const flat = (length: number) => straight(length, () => 100);

describe('a past ride', () => {
  it('can be raced from late on the course, also when it rode back a long way to cool down', () => {
    const s = session(flat(3000));
    while (!s.crossed) go(s, 1);
    go(s, 200);
    const past = s.toRide();
    expect(past.samples.d.at(-1)).toBeLessThan(2000);
    expect(Ghost.covers(past, 2200)).toBe(true);
    expect(new Ghost(past, 2200).finalDistance).toBeCloseTo(3000, 0);
  });
});

describe('a race', () => {
  const race = () => ({ level: 'harder' as const, riders: 6, seed: 5, entries: startList(6, [], 5) });

  it('does not count riders who finished and ride back as riders ahead of you', () => {
    const s = session(flat(3000), { race: race() });
    const voice = new Announcer(s, false);
    let said = '';
    while (!s.race!.bots.some((b) => b.dir < 0 && b.d < 2600)) { go(s, 1, 110); said = voice.update().map((c) => c.text).join(' ') || said; }
    const home = s.race!.bots.filter((b) => b.finished).map((b) => b.name);
    expect(home.length).toBeGreaterThan(0);
    while (!s.crossed) {
      s.tick(0.1, { power: 110, cadence: 85, hr: 140 });
      for (const c of voice.update()) for (const name of home) expect(c.text).not.toContain(name);
    }
  });

  it('gives the same place at the line as in the results', () => {
    const c = new Course(bundled('tremblant-village'));
    for (let seed = 1; seed < 60; seed++) {
      const s = session(c, { race: { level: 'even', riders: 30, seed }, header: header({ finishDistance: 700 }) });
      while (!s.crossed) s.tick(0.1, { power: 235, cadence: 85, hr: 140 });
      const { place } = s;
      go(s, 5);
      expect(s.place).toBe(place);
      expect(s.toRide().race!.results!.findIndex((r) => r.you) + 1).toBe(place);
    }
  });

  it('keeps its result when the app stops during the cool-down', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-together-'));
    try {
      const store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
      const c = new Course(bundled('mirror-lake'));
      const h = header({ courseId: 'mirror-lake', finishDistance: 1500 });
      store.saveSettings({ ...store.settings(), ...body, ftp: 200 });
      const s = session(c, { race: race(), header: h });
      const { samples: _s, efforts: _e, ...first } = s.toRide();
      store.beginRide(first);
      while (!s.crossed) go(s, 1);
      go(s, 20);
      store.logRide(s.samples, []);
      const { ride } = store.recover()!;
      expect(ride.race!.results).toEqual(s.toRide().race!.results);
      expect(store.ride('ride-1')!.race!.results).toHaveLength(7);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('a race that could not be saved', () => {
  it('comes back with the same riders after the settings were changed', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-together-'));
    try {
      const store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
      const h = header({ courseId: 'mirror-lake', finishDistance: 1500, scene: { weather: 'day', season: 'summer', body, drafting: true } });
      const s = session(new Course(bundled('mirror-lake')), { race: { level: 'even', riders: 6, seed: 5 }, header: h, drafting: true });
      const { samples: _s, efforts: _e, ...first } = s.toRide();
      store.beginRide(first);
      while (!s.crossed) go(s, 1);
      store.logRide(s.samples, []);
      store.saveSettings({ ...store.settings(), ...body, riderKg: 92, drafting: false });
      expect(store.recover()!.ride.race!.results).toEqual(s.toRide().race!.results);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('a road ridden twice', () => {
  it('is drawn at one height both ways, and keeps its own slopes for the ride', () => {
    const c = new Course(bundled('ironman-lake-placid'));
    const drawn = levelled(c);
    // The way back near 87 km follows the way out near 83.7 km, 0.9 m higher in the course's data.
    const at = (course: Course, d: number) => course.elevation(d);
    const [out, back] = [5583, 5797].map((i) => i * c.step);
    expect(Math.hypot(c.centre(out).x - c.centre(back).x, c.centre(out).y - c.centre(back).y)).toBeLessThan(5);
    let worst = 0;
    let before = 0;
    for (let i = 5583; i < 5610; i++) {
      const p = c.centre(i * c.step);
      // The nearest spot on the way back.
      let near = back;
      for (let d = 5760 * c.step; d < 5798 * c.step; d += 0.5) {
        const [a, b] = [d, near].map((x) => { const q = c.centre(x); return Math.hypot(q.x - p.x, q.y - p.y); });
        if (a < b) near = d;
      }
      before = Math.max(before, Math.abs(at(c, i * c.step) - at(c, near)));
      worst = Math.max(worst, Math.abs(at(drawn, i * c.step) - at(drawn, near)));
    }
    expect(before).toBeGreaterThan(0.15);
    expect(worst).toBeLessThan(0.06);
    expect(drawn.gradeAt(back)).toBe(c.gradeAt(back));
    expect(drawn.elevation(40000)).toBe(c.elevation(40000));
  });
});

describe('a ride that is cut off twice', () => {
  it('can still be carried on when nothing was ridden in between', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-together-'));
    try {
      const store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
      const s = session(new Course(bundled('mirror-lake')), { header: header({ courseId: 'mirror-lake' }) });
      go(s, 60);
      store.beginRide(header({ courseId: 'mirror-lake' }));
      store.logRide(s.samples, []);
      expect(store.recover()!.ride.id).toBe('ride-1');
      store.beginRide(header({ courseId: 'mirror-lake' }));
      store.logRide(s.samples, []);
      expect(store.recover()?.ride.samples.t).toEqual(s.samples.t);
      expect(store.recover()).toBeNull();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('connected roads', () => {
  it('stay in one piece when the ride stops just after turning around', () => {
    const roads = new Roads(bundled('lake-placid-roads'));
    const longest = roads.edges.reduce((a, e, i) => (e.length > roads.edges[a].length ? i : a), 0);
    const s = session(Trail.from(roads, { edge: longest, dir: 1 }), { header: header({ courseId: roads.file.id }) });
    go(s, 60);
    expect(s.turnAround()).toBe(true);
    go(s, 1);
    const ride = s.toRide();
    const back = session(asRidden(roads, ride), { header: header({ courseId: roads.file.id }), resume: { ride, away: 5 } });
    let from = back.course.centre(back.distance);
    for (let i = 0; i < 600; i++) {
      go(back, 0.1);
      const to = back.course.centre(back.distance);
      expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeLessThan(3);
      from = to;
    }
    expect(back.ridden).toBeGreaterThan(s.ridden + 200);
    expect(back.course.centre(back.distance).x).toBeCloseTo((go(s, 60), s.course.centre(back.distance).x), 0);
  });
});

describe('a route that ends where it began', () => {
  it('is a loop on a hillside too', () => {
    // A square on an even slope of 8%, begun in the middle of its uphill side.
    const at = (x: number, y: number): LonLat => [-74 + x / 80000, 44 + y / 111195];
    const points = drawnPoints([[at(0, 0), at(0, 500), at(800, 500), at(800, -500), at(0, -500), at(0, 0)]]);
    const heights = points.map((p) => 300 + 0.08 * haversine(-74, 43.9, -74, p[1]));
    const c = new Course(drawnCourse(points, heights, 'Hillside', 'drawn-1'));
    expect(c.isLoop).toBe(true);
    expect(c.gradeAt(5)).toBeCloseTo(0.08, 2);
    expect(Math.abs(c.elevation(c.lapLength - 0.01) - c.elevation(0))).toBeLessThan(0.1);
  });
});

describe('a workout', () => {
  it('announces the next step again when this one was made longer', () => {
    const watts = (value: number) => ({ unit: 'watts' as const, value });
    const workout = new WorkoutRun({ id: 'w', name: 'W', description: '', steps: [{ kind: 'steady', seconds: 60, target: watts(150) }, { kind: 'steady', seconds: 60, target: watts(250) }] }, 200);
    const s = session(flat(9000), { workout });
    const voice = new Announcer(s, false);
    const said: [number, string][] = [];
    const on = (seconds: number) => { for (let i = 0; i < seconds * 10; i++) { go(s, 0.1); said.push(...voice.update().map((c): [number, string] => [Math.round(s.time), c.text])); } };
    on(55);
    workout.extend(60);
    on(75);
    expect(said.filter(([, text]) => text.startsWith('Next')).map(([t]) => t)).toEqual([50, 110]);
  });

  it('keeps its full length when a file holds very long steps or many repeats', () => {
    const read = (xml: string) => parseWorkoutFile(new TextEncoder().encode(`<workout_file><workout>${xml}</workout></workout_file>`), '.zwo', 'x', 'w1');
    const seconds = (xml: string) => new WorkoutRun(read(xml), 200).left;
    expect(seconds('<SteadyState Duration="18000" Power="0.65"/>')).toBe(18000);
    expect(seconds('<Ramp Duration="18000" PowerLow="0.5" PowerHigh="0.7"/>')).toBe(18000);
    expect(seconds('<IntervalsT Repeat="60" OnDuration="30" OffDuration="30" OnPower="1.2" OffPower="0.5"/>')).toBe(3600);
    const erg = '[COURSE HEADER]\nMINUTES WATTS\n[END COURSE HEADER]\n[COURSE DATA]\n0 150\n300 150\n[END COURSE DATA]';
    expect(new WorkoutRun(parseWorkoutFile(new TextEncoder().encode(erg), '.erg', 'x', 'w1'), 200).left).toBe(18000);
  });
});
