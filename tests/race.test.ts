import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { CDA, CRR } from '../src/shared/physics';
import { raceEffort, RaceField, type RaceOptions } from '../src/shared/race';
import { RideSession } from '../src/shared/session';
import { bundled, straight } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const lake = new Course(bundled('mirror-lake'));
const field = (o: Partial<RaceOptions> = {}) => new RaceField({ course: lake, start: 0, finish: 3 * lake.lapLength, body, ftp: 220, drafting: false, level: 'even', riders: 14, seed: 5, ...o });
const times = (f: RaceField) => f.results({ seconds: 1e6, avgPower: 0 }).filter((r) => !r.you).map((r) => r.seconds);
const middle = (v: number[]) => v[Math.floor(v.length / 2)];
const START = { course: lake, body, laps: 1, botCount: 14, ftp: 220, ghost: null };
const HEADER = { id: 'ride-1', courseId: 'x', courseName: 'X', startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false, laps: 1, ftp: 220 };
const go = (s: RideSession, seconds: number, power: number) => { for (let i = 0; i < seconds * 10; i++) s.tick(0.1, { power, cadence: 88, hr: 150 }); };

describe('races', () => {
  it('asks for what riders can hold', () => {
    expect(raceEffort(1200)).toBeCloseTo(1.05, 2);
    expect(raceEffort(3600)).toBe(1);
    expect(raceEffort(5 * 3600)).toBeCloseTo(0.785, 2);
  });

  it('gives a field around your own strength', () => {
    // Alone at the same effort you would come in among them.
    const s = new RideSession({ ...START, laps: 3, header: { ...HEADER, laps: 3 }, race: { level: 'even', riders: 14, seed: 5 } });
    while (!s.crossed) go(s, 1, 220 * raceEffort(1300));
    const { race } = s.toRide();
    expect(race!.results).toHaveLength(15);
    const place = race!.results!.findIndex((r) => r.you) + 1;
    expect(place).toBeGreaterThan(3);
    expect(place).toBeLessThan(13);
    expect(s.place).toBe(place);
    expect(middle(times(field({ level: 'easier' })))).toBeGreaterThan(middle(times(field())) + 20);
    expect(middle(times(field({ level: 'harder' })))).toBeLessThan(middle(times(field())) - 20);
  });

  it('is the same race again from the same start, however it is stepped', () => {
    const [a, b] = [field({ drafting: true }), field({ drafting: true })];
    for (let i = 0; i < 6000; i++) a.update(0.1);
    b.update(600);
    a.bots.forEach((r, i) => expect(r.d).toBeCloseTo(b.bots[i].d, 3));
    expect(times(a)).toEqual(times(b));
    expect(times(field({ seed: 6 }))).not.toEqual(times(b));
  });

  it('makes groups when riders may shelter, and gets most of them home sooner', () => {
    const near = (f: RaceField) => { f.update(600); return f.bots.filter((b) => f.bots.some((x) => x.d - b.d > 0.4 && x.d - b.d < 4)).length; };
    expect(near(field({ drafting: true }))).toBeGreaterThan(near(field()) + 3);
    expect(middle(times(field({ drafting: true })))).toBeLessThan(middle(times(field())));
  });

  it('keeps riders on the road of a course that ends', () => {
    const f = field({ course: straight(4000, () => 100), finish: 4000 });
    f.update(1200);
    for (const b of f.bots) expect(b.d >= 0 && b.d <= 4000 && Number.isFinite(b.speed)).toBe(true);
    expect(f.place(3000, null)).toBe(15); // everyone else is home
  });

  it('goes on where a ride was cut off, and has no result before the finish', () => {
    const race = { level: 'even', riders: 5, seed: 9 } as const;
    const s = new RideSession({ ...START, header: HEADER, race });
    go(s, 200, 220);
    expect(s.turnAround()).toBe(false);
    const cut = s.toRide();
    expect(cut.race).toEqual(race);
    const back = new RideSession({ ...START, header: HEADER, race: cut.race, resume: { ride: cut, away: 30 } });
    back.bots.bots.forEach((b, i) => expect(Math.abs(b.d - s.bots.bots[i].d)).toBeLessThan(15));
  });
});
