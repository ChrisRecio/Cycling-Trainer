/** Six hours on the pretend Flux 2, sped up, with everything going wrong along the way. */
import { Decoder, Stream } from '@garmin/fitsdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { openCourse, Roads, Trail } from '../src/shared/roads';
import { ridden, SAMPLE_KEYS, type RideHeader, type RideSamples } from '../src/shared/rides';
import { RideSession } from '../src/shared/session';
import { WorkoutRun, type Step } from '../src/shared/workout';
import { bundled } from './helpers';
import { Strap } from './sim/flux2';
import { rig, type Rig } from './sim/rig';

const HOURS = 6;
const LOG_EVERY = 5; // seconds of riding, as in the app
const FTP = 220;
/** A minute hard and a minute easy, for as long as the ride lasts. */
const INTERVALS: Step[] = Array.from({ length: 36 }, () => ({
  kind: 'intervals', repeat: 5, on: { seconds: 60, target: { unit: 'ftp', value: 85 } }, off: { seconds: 60, target: { unit: 'ftp', value: 55 } },
}));

let dir: string;
let store: Store;
let r: Rig;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-long-'));
  store = new Store(dir, path.resolve('courses'), path.join(dir, 'fit'));
});
afterEach(async () => {
  await r.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe.each([
  ['ANT+, in a workout of 360 steps', 'ant', 'ironman-lake-placid', true],
  ['the Bluetooth fitness machine, on connected roads', { service: 'ftms' }, 'lake-placid-roads', false],
  ['the Bluetooth Tacx service, on 24 laps', { service: 'tacx' }, 'mirror-lake', false],
] as const)('six hours over %s', (_name, over, courseId, intervals) => {
  it('loses nothing, keeps its log small and saves', async () => {
    r = await rig(over, { devices: [
      over === 'ant' ? { kind: 'trainer', via: 'ant', id: '41234', name: 'Trainer' } : { kind: 'trainer', via: 'ble', id: 'windows-id', name: 'Trainer' },
      { kind: 'heartRate', via: 'ant', id: '777', name: 'Strap' }] });
    r.air.strap = new Strap();
    const { trainer } = r;
    trainer.cadence = 88;
    trainer.gear = 6;

    const world = openCourse(bundled(courseId));
    const laps = world.maxLaps;
    const header: RideHeader = { id: 'long', courseId, courseName: 'Long', startedAt: '2026-12-27T08:00:00Z', startDistance: 0, demo: false, laps, ftp: FTP };
    const begin = (resume: ReturnType<Store['recover']>) => {
      const course = world instanceof Roads ? resume ? new Trail(world, resume.ride.route!) : Trail.from(world, { edge: 0, dir: 1 }) : world;
      const s = new RideSession({
        course, header, laps, body: { riderKg: 70, bikeKg: 9, cda: 0.32, crr: 0.005 }, botCount: 8, ftp: FTP, ghost: null,
        workout: !intervals ? null : resume ? WorkoutRun.restore(resume.run!) : new WorkoutRun({ id: 'w', name: 'Long', description: '', steps: INTERVALS }, FTP),
        resume: resume && { ride: resume.ride, away: 30 },
      });
      const { samples: _samples, efforts: _efforts, ...h } = s.toRide();
      store.beginRide(h);
      return s;
    };
    let s = begin(null);
    let logged = 0;
    const log = () => {
      const upTo = s.samples.t.length;
      const rows = Object.fromEntries(SAMPLE_KEYS.map((k) => [k, s.samples[k].slice(logged, upTo)])) as unknown as RideSamples;
      store.logRide(rows, [...s.timer.efforts], s.workout?.save(), s.trail?.route(s.distance));
      logged = upTo;
    };
    const journal = path.join(dir, 'ride-in-progress.jsonl');

    let joules = 0;
    let n = 0;
    for (let minute = 0; minute < HOURS * 60; minute++) {
      const at = minute % 60;
      if (at === 10) { r.air.blocked = true; r.ble.inRange = false; r.ble.drop(); }
      if (at === 11) { r.air.blocked = false; r.ble.inRange = true; }
      if (at === 20) s.paused = true;
      if (at === 25) s.paused = false;
      if (at === 30) trainer.cadence = 0;
      if (at === 31) trainer.cadence = 88;
      if (at === 40) trainer.on = false;
      if (at === 41) trainer.restart();
      if (at === 50) r.air.strap!.worn = false;
      if (at === 51) r.air.strap!.worn = true;
      if (s.trail && minute % 4 === 0) s.choose(0);
      if (s.trail && minute % 45 === 44) s.turnAround();
      if (minute === 200) { // the app is killed and started again
        log();
        const before = s;
        s = begin(store.recover());
        expect(s.samples).toEqual(before.samples);
        expect(s.kilojoules).toBeCloseTo(before.kilojoules, -1);
        expect(s.timer.efforts).toEqual(before.timer.efforts);
        expect(s.workout?.save()).toEqual(before.workout?.save());
        logged = 0;
      }
      await r.run(60, () => {
        s.tick(0.1, r.devices.read());
        s.workoutEvents.splice(0);
        if (s.running) joules += trainer.watts * 0.1;
        if (n++ % 4 === 0) r.devices.setLoad(s.workout?.command ?? s.road(1));
        if (s.samples.t.length - logged >= LOG_EVERY) log();
      });
    }

    // Each hour 5 minutes of pause, 2 without a signal, and one of coasting to a stop.
    expect(s.time).toBeGreaterThan(HOURS * 3600 * 0.86);
    expect(s.time).toBeLessThan(HOURS * 3600 * 0.9);
    expect(Math.abs(s.kilojoules * 1000 / joules - 1)).toBeLessThan(0.005);
    const { t, wall, d, hr } = s.samples;
    expect(t.every((x, i) => i === 0 || (x > t[i - 1] && x - t[i - 1] < 1.3))).toBe(true); // every second of riding is there
    expect(wall.at(-1)! - HOURS * 3600).toBeCloseTo(30, -1);
    expect(hr.filter((x) => x === 0).length / hr.length).toBeLessThan(0.03);
    if (s.workout) expect(s.workout.time).toBeGreaterThan(s.time - HOURS * 40); // it waits while the rider coasts to a stop

    log();
    expect(fs.statSync(journal).size).toBeLessThan(6e6);
    const ride = s.toRide();
    expect(ride.distance).toBeCloseTo(s.ridden, -2);
    fs.copyFileSync(journal, path.join(dir, 'kept'));
    const saved = store.endRide(ride)!;
    expect(saved.fitError).toBeUndefined();
    expect(store.rides()[0]).toMatchObject({ seconds: ride.seconds, drift: expect.anything() });

    const { messages, errors } = new Decoder(Stream.fromByteArray([...fs.readFileSync(saved.fitPath!)])).read();
    expect(errors).toEqual([]);
    const { sessionMesgs: [total], recordMesgs: rows, eventMesgs: events } = messages as unknown as { sessionMesgs: Record<string, number>[]; recordMesgs: { timestamp: Date; distance: number; power: number }[]; eventMesgs: { timestamp: Date; eventType: string }[] };
    expect(total.totalDistance).toBeCloseTo(ride.distance, 0);
    expect(total.totalTimerTime).toBeCloseTo(ride.seconds, 0);
    expect(rows.length).toBeGreaterThan(t.length * 0.99);
    expect(rows.at(-1)!.distance).toBeCloseTo(ridden(d, 0).at(-1)!, 0);
    expect(rows.every((x, i) => i === 0 || (x.timestamp > rows[i - 1].timestamp && x.distance >= rows[i - 1].distance))).toBe(true);
    // The clock as the pauses in the file tell it agrees with the total.
    let running = 0;
    events.forEach((e, i) => { if (e.eventType !== 'start') running += (e.timestamp.getTime() - events[i - 1].timestamp.getTime()) / 1000; });
    expect(Math.abs(running - ride.seconds)).toBeLessThan(60);

    // Cut off at the very end instead, the log has all of it.
    store.deleteRide('long');
    fs.copyFileSync(path.join(dir, 'kept'), journal);
    const back = store.recover()!;
    // On connected roads the log keeps places to the centimetre, which moves the climbing by a hair.
    expect(back.ride).toEqual({ ...JSON.parse(JSON.stringify(ride)), ascent: expect.closeTo(ride.ascent, 1) });
    expect(back.run).toEqual(s.workout?.save() ?? null);
  }, 120_000);
});
