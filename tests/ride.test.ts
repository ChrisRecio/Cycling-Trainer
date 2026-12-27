import { Decoder, Stream } from '@garmin/fitsdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../src/main/store';
import { Course } from '../src/shared/course';
import { encodeFit } from '../src/shared/fit';
import { CDA, CRR, steadySpeed } from '../src/shared/physics';
import { caloriesFor, effortStats, emptySamples, Ghost, leaderboards, placeOf, rideTotals, routeTimes, type Ride, type RideHeader } from '../src/shared/rides';
import { WorkoutRun } from '../src/shared/workout';
import { LIBRARY } from '../src/shared/workoutLibrary';
import { findSegments, SegmentTimer } from '../src/shared/segments';
import { RideSession } from '../src/shared/session';
import { bundled, straight } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const header = (o: Partial<RideHeader> = {}): RideHeader => ({
  id: 'ride-1', courseId: 'test', courseName: 'Test road', startedAt: '2026-12-26T15:00:00.000Z', startDistance: 0, demo: false, ...o,
});
const session = (course: Course, o: { start?: number; ghost?: Ghost; bots?: number; laps?: number; workout?: WorkoutRun } = {}) => new RideSession({
  course, header: header({ courseId: course.file.id, startDistance: o.start ?? 0, laps: o.laps ?? 1 }), body, laps: o.laps ?? 1,
  botCount: o.bots ?? 0, ftp: 200, ghost: o.ghost ?? null, workout: o.workout, seed: 7,
});
const ride = (s: RideSession, seconds: number, power: number) => {
  const before = s.crossed; // stop at the finish, and go on when asked again
  for (let i = 0; i < seconds * 10 && !s.finished && s.crossed === before; i++) s.tick(0.1, { power, cadence: 85, hr: 140 });
};

describe('physics', () => {
  it.each([[200, 0], [250, 0.08], [150, 0.03]])('balances %i W at gradient %f', (power, grade) => {
    const v = steadySpeed(body, power, grade);
    const slope = Math.atan(grade);
    const force = 84 * 9.80665 * (Math.sin(slope) + CRR * Math.cos(slope)) + 0.5 * 1.225 * CDA * v * v;
    expect(force * v).toBeCloseTo(power, 0);
  });

  it('gives familiar speeds', () => {
    expect(steadySpeed(body, 200, 0) * 3.6).toBeGreaterThan(32);
    expect(steadySpeed(body, 200, 0) * 3.6).toBeLessThan(37);
    expect(steadySpeed(body, 0, -0.05) * 3.6).toBeGreaterThan(45);
    expect(steadySpeed(body, 0, 0.05)).toBe(0);
  });
});

describe('whole route times', () => {
  it('ranks finished rides from the start line, apart for each number of laps', () => {
    const r = (id: string, seconds: number, o: object = {}) => ({
      ...header({ id }), distance: 9000, seconds, ascent: 0, avgPower: 200, avgHr: 0, finished: true, efforts: [], ...o,
    });
    const times = routeTimes([
      r('slow', 1000), r('fast', 900), r('two', 1950, { distance: 18000 }), r('cut', 500, { finished: false, distance: 4000 }),
      r('late', 400, { startDistance: 5000 }), r('demo', 300, { demo: true }), r('other', 200, { courseId: 'x' }),
    ], { id: 'test', lapLength: 9000 });
    expect([...times].map(([laps, b]) => [laps, b.map((e) => e.rideId)])).toEqual([[1, ['fast', 'slow']], [2, ['two']]]);
  });
});

describe('ride session', () => {
  it('sends the trainer the same road that sets the speed', () => {
    const s = session(straight(9000, (d) => 600 + d * 0.05));
    ride(s, 400, 250);
    const road = s.road(1);
    expect(road.grade).toBeCloseTo(5, 1);
    // What a trainer would demand at this speed with these values is what the rider is putting out.
    const slope = Math.atan(road.grade / 100);
    const force = 84 * 9.80665 * (Math.sin(slope) + road.crr! * Math.cos(slope)) + 0.5 * road.air! * s.speed ** 2;
    expect(force * s.speed).toBeCloseTo(250, -0.5);
  });

  it('keeps a pace group with a rider who matches it, and says when they slip', () => {
    const c = new Course(bundled('ironman-lake-placid'));
    const go = (power: number) => {
      const s = new RideSession({ course: c, header: header(), body, laps: 1, botCount: 3, ftp: 200, ghost: null, seed: 7, paceWkg: 2.4 });
      ride(s, 1500, power);
      return s;
    };
    const matched = go(180);
    expect(matched.pace!.watts).toBe(180);
    expect(matched.pace!.state(matched.distance)).toBe('with');
    expect(matched.bots.bots).toHaveLength(8);
    const weak = go(150);
    expect(weak.pace!.state(weak.distance)).toBe('dropped');
    weak.pace!.rejoin(weak.distance, weak.speed, 1);
    expect(weak.pace!.state(weak.distance)).toBe('with');
    ride(weak, 60, 150);
    expect(weak.pace!.gap(weak.distance)).toBeGreaterThan(-9);
    expect(go(230).pace!.state(go(230).distance)).toBe('ahead');
  });

  it('turns around on the road, with the hills and the metres right', () => {
    const c = straight(9000, (d) => 100 + 0.04 * d);
    const make = (resume?: Ride) => new RideSession({
      course: c, header: header(), body, laps: 1, botCount: 6, ftp: 200, ghost: null, seed: 3, paceWkg: 2.4, resume: resume ? { ride: resume, away: 5 } : null,
    });
    const s = make();
    expect(s.turnAround()).toBe(false); // no road behind the start line
    ride(s, 300, 200);
    const far = s.distance;
    const climbed = s.ascent;
    expect(s.road(1).grade).toBeCloseTo(4, 1);
    expect(s.turnAround()).toBe(true);
    expect(s.turnAround()).toBe(false); // not twice at once
    expect(s.road(1).grade).toBeCloseTo(-4, 1);
    expect(s.pace!.state(s.distance)).toBe('with');
    ride(s, 60, 150);
    expect(s.speed).toBeGreaterThan(9);
    expect(s.distance).toBeLessThan(far - 300);
    expect(s.left).toBe(s.distance);
    expect(s.ridden).toBeCloseTo(far + (far - s.distance), 3);
    expect(s.ascent).toBeCloseTo(climbed, 5);
    const cut = s.toRide();
    expect(cut.distance).toBeCloseTo(s.ridden, -0.5);
    expect(cut.turned).toBe(true);

    // Cut off here, it goes on the same way.
    const back = make(cut);
    expect([back.dir, Math.round(back.grade * 100)]).toEqual([-1, -4]);
    expect(back.ridden).toBeCloseTo(cut.distance, 3);
    ride(back, 900, 150);
    expect(back.finished).toBe(true); // at the start line
    const whole = back.toRide();
    expect(whole.finished).toBe(false);
    expect(whole.distance).toBeCloseTo(2 * far, -0.7);
    expect(routeTimes([{ ...whole, finished: true }], { id: whole.courseId, lapLength: 100 }).size).toBe(0);
  });

  it('meets riders after turning around, and then has company again', () => {
    const s = session(straight(20000, () => 100), { bots: 8, start: 9000 });
    ride(s, 120, 200);
    s.turnAround();
    expect(s.bots.bots.every((b) => b.dir === 1)).toBe(true);
    ride(s, 420, 200);
    expect(s.bots.bots.filter((b) => b.dir === -1).length).toBeGreaterThan(5);
    const near = s.bots.bots.filter((b) => b.dir === -1).map((b) => Math.abs(b.d - s.distance));
    expect(Math.min(...near)).toBeLessThan(900);
  });

  it('does not time a segment that was turned around on', () => {
    const c = new Course(bundled('ironman-lake-placid'));
    const [first] = findSegments(c);
    const t = new SegmentTimer(c, [first]);
    t.update(first.start - 5, first.start + 5, 1, 1);
    expect(t.active).not.toBeNull();
    t.update(first.start + 5, first.start - 5, 2, 1);
    expect(t.active).toBeNull();
    expect(t.update(first.start - 5, first.end + 5, 100, 98)).toBeNull();
    expect(t.active!.startedAt).toBeGreaterThan(2);
  });

  it('brakes for corners from both sides', () => {
    const c = new Course(bundled('ironman-lake-placid'));
    const i = c.safeSpeed.indexOf(Math.min(...c.safeSpeed.slice(10, -10)));
    const at = i * c.step;
    expect(c.safeSpeedAt(at - 60)).toBeLessThan(c.safeSpeedAt(at) + 15);
    expect(c.safeSpeedAt(at + 60, -1)).toBeLessThan(Math.sqrt(c.safeSpeedAt(at, -1) ** 2 + 5 * 75) + 0.1);
  });

  it('records the average power of each second', () => {
    const s = session(straight(9000, () => 100));
    for (let i = 0; i < 300; i++) s.tick(0.1, { power: i % 2 ? 300 : 100, cadence: 85, hr: 140 });
    expect(s.samples.power.at(-2)).toBe(200);
  });

  it('gives shelter only when drafting is on', () => {
    const go = (drafting: boolean) => {
      const s = new RideSession({ course: straight(9000, () => 100), header: header(), body, laps: 1, botCount: 1, ftp: 200, ghost: null, seed: 7, drafting });
      for (let i = 0; i < 600; i++) {
        s.bots.bots[0].d = s.distance + 2; s.bots.bots[0].speed = 9;
        s.tick(0.1, { power: 200, cadence: 85, hr: 140 });
      }
      return s;
    };
    expect(go(true).speed).toBeGreaterThan(go(false).speed);
    expect(go(true).road(1).air! / go(false).road(1).air!).toBeCloseTo(0.75, 2);
  });

  it('waits for pedalling, pauses by itself at a standstill and resumes', () => {
    const s = session(straight(3000, () => 100));
    ride(s, 5, 0);
    expect(s.time).toBe(0);
    ride(s, 20, 200);
    expect(s.running).toBe(true);
    ride(s, 300, 0);
    expect(s.waiting).toBe(true);
    const at = s.time;
    ride(s, 10, 0);
    expect(s.time).toBe(at);
    ride(s, 1, 150);
    expect(s.time).toBeGreaterThan(at);
  });

  it('counts work and average speed over ride time only', () => {
    const s = session(straight(9000, () => 100));
    ride(s, 300, 200);
    s.paused = true; ride(s, 600, 0); s.paused = false;
    ride(s, 300, 100);
    expect(s.kilojoules).toBeCloseTo(90, 0);
    expect(s.avgPower).toBeCloseTo(150, 0);
    expect(s.avgSpeed).toBeCloseTo(s.distance / 600, 1);
    const r = s.toRide();
    const totals = rideTotals(r.samples);
    expect(Math.abs(totals.kilojoules - s.kilojoules)).toBeLessThan(1);
    expect(totals).toMatchObject({ maxPower: 200, maxHr: 140 });
    expect(caloriesFor(90)).toBeCloseTo(90, 0);
  });

  it('times a climb and keeps the best', () => {
    const c = straight(5000, (d) => 100 + Math.min(80, Math.max(0, d - 1500) * 0.05));
    const slow = session(c); ride(slow, 3000, 180);
    const fast = session(c); ride(fast, 3000, 260);
    const a = slow.timer.efforts.find((e) => e.segmentId.startsWith('climb'))!;
    const b = fast.timer.efforts.find((e) => e.segmentId.startsWith('climb'))!;
    expect(b.seconds).toBeLessThan(a.seconds);
    const rides = [
      { ...slow.toRide(), id: 'slow' }, { ...fast.toRide(), id: 'fast' },
      { ...fast.toRide(), id: 'demo', demo: true, efforts: [{ ...b, seconds: 1 }] },
      { ...fast.toRide(), id: 'elsewhere', courseId: 'other' },
    ].map((r) => ({ ...r, efforts: effortStats(r) }));
    const board = leaderboards(rides, 'test').get(a.segmentId)!;
    expect(board.map((e) => e.rideId)).toEqual(['fast', 'slow']);
    expect(board[0].seconds).toBe(b.seconds);
    expect(board[1]).toMatchObject({ avgPower: 180, avgHr: 140 });
    expect(placeOf(a.seconds, [b.seconds])).toBe(2);
    // Rides saved before efforts kept their start time still rank, without averages.
    expect(effortStats({ ...rides[0], efforts: [{ segmentId: 'x', lap: 0, seconds: 9 }] })).toEqual([{ segmentId: 'x', lap: 0, seconds: 9 }]);
  });

  it('rides on after the finish of a loop, and keeps the time at the line', () => {
    const c = new Course(bundled('mirror-lake'));
    const s = session(c, { laps: 1 });
    ride(s, 3600, 200);
    const { time } = s.crossed!;
    ride(s, 300, 100);
    expect(s.finished).toBe(false);
    expect(s.distance).toBeGreaterThan(c.lapLength + 1000);
    const r = s.toRide();
    expect(r).toMatchObject({ finished: true, finish: { seconds: Math.round(time * 100) / 100, avgPower: 200 } });
    expect(r.turned).toBeUndefined();
    expect(r.avgPower).toBeLessThan(195);
    expect([...routeTimes([r], { id: r.courseId, lapLength: c.lapLength })].map(([laps, [e]]) => [laps, e.seconds])).toEqual([[1, r.finish!.seconds]]);
    // Cut off while cooling down, it stays finished and goes on.
    const back = new RideSession({ course: c, header: header({ laps: 1 }), body, laps: 1, botCount: 0, ftp: 220, ghost: null, resume: { ride: r, away: 60 } });
    expect(back.crossed!.time).toBe(r.finish!.seconds);
    expect(back.left).toBeCloseTo(2 * c.lapLength - r.samples.d.at(-1)!, 0);
    // Resting for a minute ends the ride, but not while it is paused.
    s.paused = true;
    for (let i = 0; i < 900; i++) s.tick(0.1, { power: 0, cadence: 0, hr: 0 });
    expect(s.finished).toBe(false);
    s.paused = false;
    for (let i = 0; i < 9000 && !s.finished; i++) s.tick(0.1, { power: 0, cadence: 0, hr: 0 });
    expect(s.finished).toBe(true);
  });

  it('turns back where the road ends after the finish', () => {
    const c = straight(3000, () => 100);
    const s = session(c);
    ride(s, 3000, 200);
    ride(s, 200, 150);
    expect(s.dir).toBe(-1);
    expect(s.distance).toBeLessThan(2500);
    const r = s.toRide();
    expect(r.finished && !r.turned).toBe(true);
    expect(new Ghost(r, 0).finalDistance).toBeCloseTo(3000, 1);
    ride(s, 1200, 150); // to the start, and away from it again
    expect(s.finished).toBe(false);
    expect(s.ridden).toBeGreaterThan(8000);
  });

  it('does not time a segment joined halfway', () => {
    const c = straight(5000, (d) => 100 + Math.min(80, Math.max(0, d - 1500) * 0.05));
    const s = session(c, { start: 2000 });
    ride(s, 3000, 250);
    expect(s.crossed).not.toBeNull();
    expect(s.timer.efforts.some((e) => e.segmentId.startsWith('climb'))).toBe(false);
  });

  it('replays a past ride as a ghost, from any shared start point', () => {
    const c = straight(6000, () => 100);
    const old = session(c); ride(old, 3000, 180);
    const past = old.toRide();
    const now = session(c, { start: 1000, ghost: new Ghost(past, 1000) });
    ride(now, 120, 280);
    expect(now.ghost!.distanceAt(0)).toBeCloseTo(1000, 0);
    expect(now.distance).toBeGreaterThan(now.ghost!.distanceAt(now.time));
    expect(now.ghost!.lead(now.time, now.distance)!).toBeGreaterThan(0);
    expect(Ghost.covers(past, 7000)).toBe(false);
  });

  it('keeps simulated riders around the rider for a long stretch', () => {
    const c = new Course(bundled('ironman-lake-placid'));
    const s = session(c, { bots: 14, start: 5000, laps: 2 });
    let near = 0;
    for (let m = 0; m < 60; m++) {
      ride(s, 60, 160);
      near += s.bots.bots.filter((b) => Math.abs(b.d - s.distance) < 800).length;
      for (const b of s.bots.bots) expect(Number.isFinite(b.d) && b.speed < 30).toBe(true);
    }
    expect(near / 60).toBeGreaterThan(6);
  });

  it('does not stack simulated riders on the start line', () => {
    for (const c of [new Course(bundled('ironman-lake-placid')), straight(20000, () => 100)]) {
      const at = session(c, { bots: 14 }).bots.bots.map((b) => b.d).sort((a, b) => a - b);
      at.slice(1).forEach((d, i) => expect(d - at[i]).toBeGreaterThan(0));
    }
  });

  it('rides both laps of Lake Placid to the finish', () => {
    const c = new Course(bundled('ironman-lake-placid'));
    const s = session(c, { laps: 2 });
    ride(s, 12 * 3600, 180);
    expect(s.crossed).not.toBeNull();
    const r = s.toRide();
    expect(r.distance).toBeCloseTo(c.lapLength * 2, -1);
    expect(r.ascent).toBeGreaterThan(1850);
    expect(r.seconds / 3600).toBeGreaterThan(5);
    expect(r.seconds / 3600).toBeLessThan(7.5);
    expect(new Set(s.timer.efforts.map((e) => e.lap))).toEqual(new Set([0, 1]));
  });
});

describe('FIT file', () => {
  it('is read correctly by the official Garmin decoder', () => {
    const c = new Course({ ...bundled('ironman-mont-tremblant') });
    const s = session(c, { start: 4000 });
    ride(s, 300, 210);
    s.paused = true; ride(s, 60, 0); s.paused = false;
    ride(s, 120, 190);
    const r = s.toRide();
    const bytes = encodeFit(r, c);
    const decoder = new Decoder(Stream.fromByteArray([...bytes]));
    expect(decoder.isFIT()).toBe(true);
    expect(decoder.checkIntegrity()).toBe(true);
    const { messages, errors } = decoder.read();
    expect(errors).toEqual([]);
    const m = messages as Record<string, Record<string, unknown>[]>;
    expect(m.fileIdMesgs[0].type).toBe('activity');
    const [ses] = m.sessionMesgs;
    expect(ses.sport).toBe('cycling');
    expect(ses.subSport).toBe('virtualActivity');
    expect(ses.totalDistance as number).toBeCloseTo(r.distance, 0);
    expect(ses.totalTimerTime as number).toBeCloseTo(420, 0);
    expect(ses.totalElapsedTime as number).toBeCloseTo(480, -1);
    expect(ses.avgPower as number).toBeCloseTo(204, -1);
    expect(ses.startTime).toEqual(new Date('2026-12-26T15:00:00Z'));
    expect(m.recordMesgs.length).toBeGreaterThan(400);
    const rec = m.recordMesgs[200];
    expect(rec.power).toBe(210);
    expect(rec.heartRate).toBe(140);
    expect(rec.cadence).toBe(85);
    const p = c.centre(r.samples.d[200]);
    const [lon, lat] = c.toLonLat(p.x, p.y);
    expect((rec.positionLat as number) * (180 / 2 ** 31)).toBeCloseTo(lat, 4);
    expect((rec.positionLong as number) * (180 / 2 ** 31)).toBeCloseTo(lon, 4);
    expect(rec.altitude as number).toBeCloseTo(p.z, 0);
    expect(m.eventMesgs.map((e) => e.eventType)).toEqual(['start', 'stop', 'start', 'stopAll']);
  });
});

describe('saved files', () => {
  let dir: string;
  let store: Store;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const lakePlacid = () => new Course(bundled('ironman-lake-placid'));

  it('saves a ride with its FIT file', () => {
    const s = session(lakePlacid()); ride(s, 60, 200);
    const saved = store.endRide(s.toRide())!;
    expect(fs.existsSync(saved.fitPath!)).toBe(true);
    expect(store.rides()).toHaveLength(1);
    expect(store.ride('ride-1')!.samples.t.length).toBeGreaterThan(55);
    fs.rmSync(saved.fitPath!);
    expect(fs.existsSync(store.fitPath('ride-1')!)).toBe(true);
  });

  it('recovers a ride after a crash, even with a torn last line', () => {
    const s = session(lakePlacid()); ride(s, 90, 200);
    store.beginRide(header({ courseId: 'ironman-lake-placid', courseName: 'Ironman Lake Placid' }));
    store.logRide(s.samples, []);
    fs.appendFileSync(path.join(dir, 'data', 'ride-in-progress.jsonl'), '{"rows":{"t":[9');
    const r = store.recover()!.ride;
    expect(Math.abs(r.distance - s.distance)).toBeLessThan(15); // at most the last second
    expect(store.rides()).toHaveLength(1);
    expect(store.recover()).toBeNull();
  });

  const cutOff = (s: RideSession, courseId = 'ironman-lake-placid') => {
    store.beginRide(header({ courseId, laps: 2 }));
    store.logRide(s.samples, s.timer.efforts);
  };

  it('waits for a file that Windows still holds', () => {
    const s = session(lakePlacid()); ride(s, 90, 200);
    cutOff(s);
    const held = (times: number, code: string) => {
      const real = fs.renameSync;
      vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
        if (times-- > 0) throw Object.assign(new Error('held'), { code });
        real(a, b);
      });
    };
    held(99, 'ENOSPC');
    expect(store.recover()).toBeNull();
    vi.restoreAllMocks();
    held(2, 'EPERM');
    expect(store.recover()!.ride.id).toBe('ride-1');
    vi.restoreAllMocks();
  });

  it('keeps logging after a write that was cut short', () => {
    const s = session(lakePlacid()); ride(s, 90, 200);
    store.beginRide(header({ courseId: 'ironman-lake-placid' }));
    fs.appendFileSync(path.join(dir, 'data', 'ride-in-progress.jsonl'), '{"rows":{"t":[1');
    store.logRide(s.samples, []);
    expect(store.recover()!.ride.samples.t).toEqual(s.samples.t);
  });

  it('remembers how far a cut-off workout had come', () => {
    const run = new WorkoutRun(LIBRARY.find((w) => w.id === 'recovery-30')!, 200);
    const s = session(lakePlacid(), { workout: run }); ride(s, 90, 120);
    store.beginRide(header({ courseId: 'ironman-lake-placid', workout: run.record() }));
    store.logRide(s.samples, [], run.save());
    const found = store.recover()!;
    expect(found.run!.time).toBeCloseTo(run.time, 5);
    expect(found.ride.workout).toEqual(run.record());
    expect(store.ride('ride-1')).not.toHaveProperty('run');
  });

  it('reads a log from version 0.20, which said everything in every line', () => {
    const run = new WorkoutRun(LIBRARY.find((w) => w.id === 'recovery-30')!, 200);
    const s = session(lakePlacid(), { workout: run }); ride(s, 90, 120);
    const effort = { segmentId: 'climb-1', lap: 0, seconds: 40, at: 10 };
    store.beginRide(header({ courseId: 'ironman-lake-placid', workout: run.record() }));
    for (const rows of [s.samples, emptySamples()]) fs.appendFileSync(path.join(dir, 'data', 'ride-in-progress.jsonl'), `\n${JSON.stringify({ rows, efforts: [effort], run: run.save() })}\n`);
    const found = store.recover()!;
    expect(found.ride.efforts).toEqual([effort]);
    expect(found.run).toEqual(run.save());
  });

  it('keeps a ride whose course or FIT folder is gone', () => {
    const s = session(lakePlacid()); ride(s, 90, 200);
    cutOff(s, 'gpx-deleted');
    expect(store.recover()!.ride.samples.t.length).toBeGreaterThan(80);
    expect(store.rides()).toHaveLength(1);
    fs.writeFileSync(path.join(dir, 'blocked'), '');
    const blocked = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'blocked', 'fit'));
    const saved = blocked.endRide({ ...s.toRide(), id: 'ride-2', courseId: 'ironman-lake-placid' })!;
    expect(saved.fitPath).toBeNull();
    expect(saved.fitError).toBeTruthy();
    expect(store.rides()).toHaveLength(2);
  });

  it('does not overwrite the log of a ride that could not be saved', () => {
    const s = session(lakePlacid()); ride(s, 90, 200);
    cutOff(s);
    store.beginRide(header({ id: 'ride-2', courseId: 'ironman-lake-placid' }));
    expect(store.recover()!.ride.id).toBe('ride-1');
    expect(fs.readdirSync(path.join(dir, 'data')).filter((f) => f.endsWith('.jsonl'))).toEqual([]);
  });

  it('carries on a ride that was cut off, in one file', () => {
    const s = session(lakePlacid(), { laps: 2 }); ride(s, 600, 220);
    cutOff(s);
    const before = store.recover()!.ride;
    const course = lakePlacid();
    const again = new RideSession({
      course, header: header({ courseId: 'ironman-lake-placid', laps: 2 }), body, laps: before.laps!, botCount: 3, ftp: 200, ghost: null,
      resume: { ride: before, away: 300 },
    });
    expect(again.distance).toBe(before.samples.d.at(-1));
    expect(again.finish).toBe(course.lapLength * 2);
    expect(again.kilojoules).toBeCloseTo(s.kilojoules, 0);
    expect(again.timer.active?.segment.id).toBe(s.timer.active?.segment.id);
    expect(again.timer.efforts).toEqual(s.timer.efforts);
    ride(again, 60, 220);
    const whole = again.toRide();
    expect(whole.samples.power[before.samples.power.length]).toBe(220);
    expect(whole.seconds).toBeGreaterThan(before.seconds + 55);
    const gap = whole.samples.wall[before.samples.wall.length] - before.samples.wall.at(-1)!;
    expect(gap).toBeGreaterThan(299);
    store.endRide(whole);
    expect(store.rides()).toHaveLength(1);
    // A second crash before the new log has caught up must not shrink the saved ride.
    store.beginRide(header({ courseId: 'ironman-lake-placid' }));
    store.logRide(s.samples, []);
    expect(store.recover()).toBeNull();
    expect(store.ride('ride-1')!.samples.t).toHaveLength(whole.samples.t.length);
  });

  it('stands still while the trainer cannot be heard, then rides on', () => {
    const s = session(lakePlacid()); ride(s, 60, 200);
    const before = { d: s.distance, t: s.time, kj: s.kilojoules, bot: s.bots.bots[0]?.d };
    for (let i = 0; i < 300; i++) s.tick(0.1, { power: 0, cadence: 0, hr: 0, lost: true });
    expect({ d: s.distance, t: s.time, kj: s.kilojoules, bot: s.bots.bots[0]?.d }).toEqual(before);
    ride(s, 5, 200);
    expect(s.distance).toBeGreaterThan(before.d + 20);
    expect(s.samples.wall.at(-1)! - s.samples.t.at(-1)!).toBeCloseTo(30, 0); // shows as a pause in the FIT file
    for (let i = 0; i < 20; i++) s.tick(0.1, { power: 0, cadence: 0, hr: 0 });
    expect(s.time).toBeGreaterThan(before.t + 6.5); // coasting with a live signal is still riding
  });

  it('drops rides under 30 seconds and rejects unsafe names', () => {
    const s = session(lakePlacid()); ride(s, 10, 200);
    expect(store.endRide(s.toRide())).toBeNull();
    expect(() => store.ride('../settings')).toThrow();
  });
});
