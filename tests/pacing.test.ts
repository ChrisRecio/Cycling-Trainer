import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { PacingPlan } from '../src/shared/pacing';
import { CDA, CRR } from '../src/shared/physics';
import { RideSession } from '../src/shared/session';
import { bundled, straight } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const lake = new Course(bundled('ironman-lake-placid'));
const plan = (o: Partial<ConstructorParameters<typeof PacingPlan>[0]> = {}) => new PacingPlan({ course: lake, start: 0, finish: lake.lapLength, body, ftp: 220, effort: 75, ...o });

describe('pacing plan', () => {
  const p = plan();

  it('asks for more uphill and less downhill, for the effort chosen', () => {
    const { climbs, flat, descents } = p.byRoad();
    expect(climbs!).toBeGreaterThan(flat! + 10);
    expect(descents!).toBeLessThan(flat! - 20);
    expect(p.normal / 220).toBeCloseTo(0.75, 1.7);
    expect(p.average).toBeLessThan(p.normal);
    expect(Math.max(...p.watts)).toBeLessThanOrEqual(265);
  });

  it('predicts the time that riding it takes', () => {
    const s = new RideSession({
      course: lake, body, laps: 1, botCount: 0, ftp: 220, ghost: null,
      header: { id: 'r', courseId: 'x', courseName: 'X', startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false, laps: 1 },
    });
    let worst = 0;
    while (!s.crossed) {
      s.tick(0.1, { power: p.target(s.distance), cadence: 88, hr: 0 });
      worst = Math.max(worst, Math.abs(p.timeAt(s.distance) - s.time));
    }
    expect(Math.abs(s.crossed.time - p.seconds)).toBeLessThan(15);
    expect(worst).toBeLessThan(20);
  });

  it('is faster than even power for the same strain', () => {
    const hilly = straight(20000, (d) => 200 + 60 * Math.sin(d / 800));
    const q = plan({ course: hilly, finish: 20000 });
    const s = new RideSession({
      course: hilly, body, laps: 1, botCount: 0, ftp: 220, ghost: null,
      header: { id: 'r', courseId: 'x', courseName: 'X', startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false, laps: 1 },
    });
    while (!s.crossed) s.tick(0.1, { power: q.normal, cadence: 88, hr: 0 });
    expect(q.seconds).toBeLessThan(s.crossed.time - 20);
  });

  it('starts anywhere, and says what comes next', () => {
    const q = plan({ start: 30000, finish: 45050 });
    expect(q.timeAt(30000)).toBe(0);
    expect(q.timeAt(45050)).toBeCloseTo(q.seconds, 5);
    expect(q.timeAt(45049)).toBeLessThan(q.seconds);
    const next = p.next(0)!;
    expect(next.watts).toBe(p.target(next.distance + 1));
    expect(plan({ course: straight(3000, () => 50), finish: 3000 }).next(0)).toBeNull();
  });
});
