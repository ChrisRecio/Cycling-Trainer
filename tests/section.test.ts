import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { PacingPlan } from '../src/shared/pacing';
import { CDA, CRR } from '../src/shared/physics';
import { Ghost, routeTimes, sectionTimes, type Ride, type RideHeader } from '../src/shared/rides';
import { sectionBetween, sectionChoices } from '../src/shared/section';
import { findSegments } from '../src/shared/segments';
import { finishOf, RideSession } from '../src/shared/session';
import { bundled, straight } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const lake = new Course(bundled('ironman-lake-placid'));
const mirror = new Course(bundled('mirror-lake'));
const road = straight(9000, (d) => 100 + 0.01 * d);
const make = (course: Course, start: number, finish: number | undefined, o: { ghost?: Ghost; resume?: Ride; race?: boolean; id?: string } = {}) => {
  const header: RideHeader = {
    id: o.id ?? 'ride-1', courseId: course.file.id, courseName: 'X', startedAt: '2026-12-27T15:00:00.000Z', demo: false, laps: 1,
    startDistance: start, ...(finish && { finishDistance: finish }),
  };
  return new RideSession({
    course, header, body, laps: 1, botCount: 0, ftp: 220, ghost: o.ghost ?? null, seed: 7,
    race: o.race ? { level: 'even', riders: 6, seed: 5 } : null, resume: o.resume ? { ride: o.resume, away: 5 } : null,
  });
};
const go = (s: RideSession, until: (s: RideSession) => boolean, power = 220) => {
  for (let i = 0; i < 200000 && !until(s) && !s.finished; i++) s.tick(0.1, { power, cadence: 88, hr: 140 });
  return s;
};

describe('choosing a part of a course', () => {
  it('offers the last stretch and every climb, all within one lap', () => {
    const segments = findSegments(lake);
    const list = sectionChoices(lake, segments, false);
    expect(list.filter((x) => x.last).map((x) => x.last)).toEqual([5, 10, 20, 30, 50]);
    expect(list.filter((x) => x.climb)).toHaveLength(segments.filter((s) => s.kind === 'climb').length);
    for (const s of list) {
      expect(s.start).toBeGreaterThanOrEqual(0);
      expect(s.finish).toBeLessThanOrEqual(lake.lapLength);
    }
    expect(sectionChoices(mirror, [], false)).toEqual([]);
    expect(sectionChoices(lake, [], true).at(-1)!.finish - sectionChoices(lake, [], true).at(-1)!.start).toBeCloseTo(48280, 0);
  });

  it('keeps a stretch on the road and long enough, whichever end was picked first', () => {
    expect(sectionBetween(7000, 3000, 9000)).toEqual({ start: 3000, finish: 7000 });
    expect(sectionBetween(8900, 8950, 9000)).toEqual({ start: 8500, finish: 9000 });
    expect(sectionBetween(100, 200, 9000)).toEqual({ start: 100, finish: 600 });
  });

  it('adds up the climbing of a stretch', () => {
    expect(road.climbing(2000, 5000)).toBeCloseTo(30, 0);
    expect(lake.climbing(0, lake.lapLength)).toBeCloseTo(lake.gainPerLap, -1);
    expect(lake.climbing(0, 40000) + lake.climbing(40000, lake.lapLength)).toBeCloseTo(lake.gainPerLap, -1);
  });
});

describe('riding a part of a course', () => {
  it('finishes at the chosen place and then goes on along the road', () => {
    const s = go(make(road, 3000, 5000), (x) => x.crossed !== null);
    expect(s.left).toBeCloseTo(4000, -1);
    const ride = s.toRide();
    expect(ride).toMatchObject({ finished: true, startDistance: 3000, finishDistance: 5000 });
    expect(ride.finish!.seconds).toBeCloseTo(s.crossed!.time, 1);
    go(s, (x) => x.distance > 5500);
    expect(s.dir).toBe(1);
    expect(s.toRide().finish).toEqual(ride.finish);
    // Cut off while cooling down, it carries on to the end of the road.
    const again = make(road, 3000, 5000, { resume: s.toRide() });
    expect(again.finish).toBeCloseTo(road.lapLength, 3);
    expect(again.crossed!.time).toBeCloseTo(s.crossed!.time, 1);
    // On a loop it goes on round.
    const loop = go(make(mirror, 1000, 2500), (x) => x.crossed !== null);
    expect(loop.finish).toBeCloseTo(2500 + mirror.lapLength, 3);
  });

  it('carries on to the same finish after a cut', () => {
    const s = go(make(road, 3000, 5000), (x) => x.distance > 4000);
    expect(s.toRide().finished).toBe(false);
    expect(make(road, 3000, 5000, { resume: s.toRide() }).left).toBeCloseTo(5000 - s.toRide().samples.d.at(-1)!, 1);
  });

  it('times only the climbs and sprints that lie inside it', () => {
    const [climb] = sectionChoices(lake, findSegments(lake), false).filter((x) => x.climb);
    const s = go(make(lake, climb.start, climb.finish), (x) => x.crossed !== null);
    expect(s.toRide().efforts.map((e) => e.segmentId)).toContain(climb.id);
    const short = go(make(lake, climb.start, climb.finish - 100), (x) => x.crossed !== null);
    expect(short.toRide().efforts.map((e) => e.segmentId)).not.toContain(climb.id);
  });

  it('races to its own finish, and plans the pace to it', () => {
    const s = go(make(road, 3000, 5000, { race: true }), (x) => x.crossed !== null);
    const { results } = s.toRide().race!;
    expect(results).toHaveLength(7);
    for (const r of results!) expect(Math.abs(r.seconds - s.crossed!.time) / s.crossed!.time).toBeLessThan(0.4);
    const plan = new PacingPlan({ course: road, start: 3000, finish: finishOf(road, 1, 5000), body, ftp: 220, effort: 100 });
    expect(plan.seconds).toBeLessThan(400);
  });

  it('races a past ride of the whole course over the part', () => {
    const past = go(make(road, 0, undefined), (x) => x.crossed !== null, 250).toRide();
    const ghost = new Ghost(past, 3000);
    const s = go(make(road, 3000, 5000, { ghost }), (x) => x.distance > 4900, 150);
    expect(ghost.lead(s.time, s.distance)!).toBeLessThan(-10);
  });
});

describe('best times', () => {
  const rides = [
    ['whole', 0, undefined, 250], ['part', 3000, 5000, 200], ['faster', 3000, 5000, 260], ['longer', 3000, 6000, 300], ['to the end', 7000, undefined, 200],
  ].map(([id, start, finish, power]) => {
    const s = go(make(road, start as number, finish as number | undefined, { id: id as string }), (x) => x.crossed !== null, power as number);
    return s.toRide();
  });
  const course = { id: 'test', lapLength: road.lapLength, isLoop: false };

  it('keeps parts out of the times for the whole route', () => {
    expect([...routeTimes(rides, course).values()].flat().map((e) => e.rideId)).toEqual(['whole']);
    // Not even one from the start line.
    expect(routeTimes([{ ...rides[1], startDistance: 0 }], course).size).toBe(0);
  });

  it('ranks rides of the same part, whichever lap they were on', () => {
    expect(sectionTimes(rides, course, { start: 3000, finish: 5000 }).map((e) => e.rideId)).toEqual(['faster', 'part']);
    expect(sectionTimes(rides, course, { start: 7000, finish: road.lapLength }).map((e) => e.rideId)).toEqual(['to the end']);
    const L = 9000;
    const later = { ...rides[1], startDistance: 3000 + L, finishDistance: 5000 + L };
    expect(sectionTimes([later], { id: 'test', lapLength: L, isLoop: true }, { start: 3000, finish: 5000 })).toHaveLength(1);
    expect(sectionTimes([later], { id: 'test', lapLength: L, isLoop: false }, { start: 3000, finish: 5000 })).toHaveLength(0);
  });
});
