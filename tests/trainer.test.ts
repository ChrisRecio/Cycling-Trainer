/** The app's device code against a pretend Flux 2, over all three ways it can be reached. See tests/sim/flux2.ts for what is assumed. */
import { afterEach, describe, expect, it } from 'vitest';
import { airDrag } from '../src/shared/physics';
import { RideSession } from '../src/shared/session';
import { WorkoutRun } from '../src/shared/workout';
import { ASSUMED, Strap } from './sim/flux2';
import { rig, type Rig } from './sim/rig';
import { straight } from './helpers';

const FTMS = { service: 'ftms' } as const;
const TACX = { service: 'tacx' } as const;
const WAYS = [['ANT+', 'ant'], ['Bluetooth fitness machine', FTMS], ['Bluetooth Tacx service', TACX]] as const;

let r: Rig;
afterEach(async () => { await r.stop(); });
const start = async (...how: Parameters<typeof rig>) => (r = await rig(...how));
const ride = (rpm = 90, gear = 5) => { r.trainer.cadence = rpm; r.trainer.gear = gear; };
const road = { grade: 5, air: 0.38, crr: 0.005 };

describe.each(WAYS)('Flux 2 over %s', (_name, over) => {
  it('connects, and reads what the trainer measures', async () => {
    await start(over);
    ride();
    await r.run(12);
    expect(r.devices.link.trainer).toBe('live');
    const read = r.devices.read();
    expect(read.cadence).toBe(90);
    expect(Math.abs(read.power - r.trainer.watts)).toBeLessThanOrEqual(2);
    expect(r.devices.wheelSpeed).toBeCloseTo(7.5, 1);
    expect(read.lost).toBe(false);
  });

  it('makes the trainer feel the road, to the watt it would take outdoors', async () => {
    await start(over, { riderKg: 66, bikeKg: 9 });
    ride();
    await r.run(8);
    r.devices.setLoad(road);
    await r.run(6);
    const { target } = r.trainer;
    expect(target).toEqual({ grade: 5, air: expect.closeTo(0.38, 5), crr: expect.closeTo(0.005, 6) });
    // Fitness machines are never told the weight, so the trainer keeps its own.
    const kg = over === FTMS ? ASSUMED.weight : 75;
    const outdoors = 7.5 * (kg * 9.80665 * (Math.sin(Math.atan(0.05)) + 0.005) + 0.5 * 0.38 * 7.5 ** 2);
    expect(Math.abs(r.devices.read().power - outdoors)).toBeLessThan(3);
  });

  it('holds a set power through gear changes, and gives the hill back', async () => {
    await start(over);
    ride();
    await r.run(8);
    r.devices.setLoad({ watts: 210 });
    await r.run(5);
    expect(r.devices.read().power).toBeCloseTo(210, -1);
    ride(75, 7);
    await r.run(6);
    expect(Math.abs(r.devices.read().power - 210)).toBeLessThanOrEqual(2);
    await r.run(60); // still held after a minute of repeats
    expect(r.trainer.target).toEqual({ watts: 210 });
    r.devices.setLoad(road);
    await r.run(3);
    expect(r.trainer.target).toMatchObject({ grade: 5 });
  });

  it('never leaves an old load on the trainer when loads change fast', async () => {
    await start(over);
    ride();
    await r.run(8);
    for (let i = 0; i < 40; i++) {
      r.devices.setLoad(i % 7 === 3 ? { watts: 150 + i } : { grade: i / 5, air: 0.3 + i / 200, crr: 0.005 });
      await r.run(0.1);
    }
    r.devices.setLoad({ watts: 180 });
    await r.run(1.5);
    expect(r.trainer.target).toEqual({ watts: 180 });
  });

  it('follows a whole workout', async () => {
    await start(over);
    const run = new WorkoutRun({ id: 'w', name: 'W', description: '', steps: [
      { kind: 'steady', seconds: 60, target: { unit: 'watts', value: 140 } },
      { kind: 'intervals', repeat: 2, on: { seconds: 40, target: { unit: 'watts', value: 260 } }, off: { seconds: 40, target: { unit: 'watts', value: 110 } } },
    ] }, 220);
    const body = { riderKg: 70, bikeKg: 9, cda: 0.32, crr: 0.005 };
    const session = new RideSession({
      course: straight(20000, (d) => 100 + d * 0.03), body, laps: 1, botCount: 0, ftp: 220, ghost: null, workout: run,
      header: { id: 'x', courseId: 'test', courseName: 'Test', startedAt: '2026-12-27T00:00:00Z', startDistance: 0 } as never,
    });
    ride();
    await r.run(8);
    let n = 0;
    await r.run(230, () => {
      session.tick(0.1, r.devices.read());
      if (n++ % 4 === 0) r.devices.setLoad(session.workout!.command ?? session.road(1));
    });
    const averages = run.save()!.steps.map((s) => s.average);
    [140, 260, 110, 260].forEach((w, i) => expect(Math.abs(averages[i] - w)).toBeLessThan(12));
    expect(r.trainer.target).toMatchObject({ grade: expect.closeTo(3, 1), air: expect.closeTo(airDrag(body, 100), 1) });
  });

  it('calibrates from start to finish, with the load left alone until the end', async () => {
    await start(over);
    r.trainer.needsCalibration = true;
    ride();
    await r.run(10);
    if (over !== FTMS) expect(r.devices.uncalibrated).toBe(true);
    const seen: string[] = [];
    let n = 0;
    const watch = () => {
      const c = r.devices.calibration!;
      c.tick(performance.now() / 1000);
      if (seen.at(-1) !== c.step) seen.push(c.step);
      r.devices.setLoad({ grade: (n++ % 30) / 10 }); // something keeps changing the load
      if (c.step === 'coast') r.trainer.cadence = 0;
    };
    void r.devices.calibrate();
    await r.run(6, watch);
    expect(r.devices.calibration!.target! * 3.6).toBeCloseTo(37, 0);
    ride(105, 6.5);
    await r.run(40, watch);
    expect(seen.filter((s) => s !== 'waiting')).toEqual(['faster', 'coast', 'done']);
    void r.devices.endCalibration();
    r.devices.setLoad({ grade: 4 });
    ride();
    await r.run(5);
    expect(r.devices.uncalibrated).toBe(false);
    expect(r.trainer.target).toMatchObject({ grade: 4 });
  });

  it('gives up cleanly when the rider cancels a calibration, or never gets up to speed', async () => {
    await start(over);
    ride();
    await r.run(8);
    r.devices.setLoad({ watts: 160 });
    await r.run(3);
    void r.devices.calibrate();
    await r.run(3);
    expect(r.trainer.spinDown).toBe('faster');
    void r.devices.endCalibration();
    await r.run(4);
    expect(r.trainer.spinDown).toBeNull();
    expect(r.trainer.target).toEqual({ watts: 160 });
    void r.devices.calibrate();
    await r.run(ASSUMED.spinDownPatience + 5);
    expect(r.devices.calibration!.step).toBe('failed');
    void r.devices.calibrate();
    await r.run(3);
    expect(r.devices.calibration!.step).toBe('faster');
  });

  it('sends everything again when the trainer has been switched off and on', async () => {
    await start(over);
    ride();
    await r.run(8);
    r.devices.setLoad(road);
    await r.run(3);
    r.trainer.on = false;
    await r.run(10);
    expect(r.devices.link.trainer).toBe('lost');
    expect(r.devices.read()).toMatchObject({ power: 0, lost: true });
    r.trainer.restart();
    await r.run(12);
    expect(r.devices.link.trainer).toBe('live');
    expect(r.trainer.target).toMatchObject({ grade: 5, air: expect.closeTo(0.38, 5) });
    if (over !== FTMS) expect(r.trainer.weight).toBeCloseTo(79);
  });

  it.skipIf(over === FTMS)('tells the trainer a new weight', async () => { // fitness machines have no way to
    await start(over);
    ride();
    await r.run(8);
    expect(r.trainer.weight).toBeCloseTo(79);
    r.save({ riderKg: 82.5 });
    await r.run(3);
    expect(r.trainer.weight).toBeCloseTo(91.5);
  });
});

describe('ANT+ radio trouble', () => {
  it('gets every kind of page through a bad patch', async () => {
    const { air } = await start('ant');
    air.loseReplies = 7;
    ride();
    await r.run(10);
    r.devices.setLoad(road);
    air.loseReplies = 5;
    await r.run(6);
    expect(r.trainer.weight).toBeCloseTo(79);
    expect(r.trainer.target).toMatchObject({ grade: 5, air: expect.closeTo(0.38, 5) });
  });

  it('keeps the ride going through a short gap, and knows a long one', async () => {
    const { air } = await start('ant');
    ride();
    await r.run(8);
    air.blocked = true;
    await r.run(3);
    expect(r.devices.read().lost).toBe(false);
    expect(r.devices.link.trainer).toBe('live');
    r.devices.setLoad(road); // while the stick has gone back to searching
    await r.run(4);
    expect(r.devices.link.trainer).toBe('lost');
    air.blocked = false;
    await r.run(2.5);
    expect(r.devices.link.trainer).toBe('live');
    expect(r.trainer.target).toMatchObject({ grade: 5, air: expect.closeTo(0.38, 5) });
  });

  it('gets new air drag across when the stick refuses a message in a gap', async () => {
    const { air } = await start('ant');
    ride();
    await r.run(8);
    r.devices.setLoad(road);
    await r.run(3);
    air.blocked = true;
    await r.run(2.5);
    r.devices.setLoad({ ...road, air: 0.3 });
    await r.run(1);
    expect(air.stick!.refused).toContain(21);
    air.blocked = false;
    await r.run(6);
    expect(r.trainer.target).toMatchObject({ grade: 5, air: expect.closeTo(0.3, 5) });
  });

  it('starts a spin-down although the first request met a gap', async () => {
    const { air } = await start('ant');
    ride();
    await r.run(8);
    air.blocked = true;
    await r.run(2.5);
    void r.devices.calibrate();
    await r.run(1);
    air.blocked = false;
    await r.run(6);
    expect(r.trainer.spinDown).toBe('faster');
    expect(r.devices.calibration!.step).toBe('faster');
  });

  it('tells the weight to a trainer that restarted within a few seconds', async () => {
    await start('ant');
    ride();
    await r.run(8);
    r.devices.setLoad(road);
    await r.run(3);
    r.trainer.on = false;
    await r.run(3);
    r.trainer.restart();
    await r.run(5);
    expect(r.trainer.weight).toBeCloseTo(79);
    expect(r.trainer.target).toMatchObject({ grade: 5, air: expect.closeTo(0.38, 5) });
  });

  it('still tells the weight when a calibration starts straight away', async () => {
    const { air } = await start('ant');
    while (!r.trainer.heard.length && r.devices.link.trainer !== 'live') await r.run(0.1);
    void r.devices.calibrate();
    await r.run(4);
    expect(air.stick!.refused).toEqual([]);
    expect(r.trainer.spinDown).toBe('faster');
    void r.devices.endCalibration();
    await r.run(3);
    expect(r.trainer.weight).toBeCloseTo(79);
  });

  it('picks up again after the stick was pulled out', async () => {
    const { air } = await start('ant');
    ride();
    await r.run(8);
    r.devices.setLoad(road);
    await r.run(2);
    air.unplug();
    await r.run(6);
    expect(r.devices.antState.state).toBe('error');
    expect(r.devices.trouble).toMatch(/ride waits/);
    air.unplugged = false;
    await r.run(10, () => r.devices.setLoad(road)); // the ride screen keeps sending
    expect(r.devices.link.trainer).toBe('live');
    expect(r.trainer.target).toMatchObject({ grade: 5 });
    expect(r.trainer.weight).toBeCloseTo(79);
  });

  it('finds the trainer and strap in a search, then follows both', async () => {
    const { air } = await start('ant', { devices: [] });
    air.strap = new Strap();
    void r.devices.scanAnt();
    await r.run(4);
    expect(r.devices.found.map((d) => [d.kind, d.id])).toEqual([['trainer', '41234'], ['heartRate', '777']]);
    r.save({ devices: [...r.devices.found] });
    void r.devices.connectAnt();
    ride();
    await r.run(6);
    expect(r.devices.read()).toMatchObject({ cadence: 90, hr: 140, lost: false });
    air.strap.worn = false;
    await r.run(8);
    expect(r.devices.read().hr).toBe(0);
  });
});

describe('calibration flags', () => {
  it('stops asking once the trainer no longer does', async () => {
    await start('ant');
    r.trainer.needsCalibration = true;
    ride();
    await r.run(8);
    expect(r.devices.uncalibrated).toBe(true);
    r.trainer.needsCalibration = false; // calibrated in Tacx's app
    await r.run(2);
    expect(r.devices.uncalibrated).toBe(false);
  });
});

describe('Bluetooth trouble', () => {
  it('waits for each answer of a strict trainer', async () => {
    const { ble } = await start(FTMS);
    ride();
    await r.run(10);
    for (let i = 0; i < 20; i++) { r.devices.setLoad({ grade: i / 2 }); await r.run(0.1); }
    await r.run(3);
    expect(ble.tooSoon).toBe(0);
    expect(r.trainer.target).toMatchObject({ grade: 9.5 });
  });

  it('manages with a trainer that never answers', async () => {
    await start({ ...FTMS, silent: true });
    ride();
    await r.run(12);
    expect(r.devices.link.trainer).toBe('live');
    r.devices.setLoad({ watts: 200 });
    await r.run(3);
    expect(r.trainer.target).toEqual({ watts: 200 });
    r.devices.setLoad({ watts: 230 });
    await r.run(0.5);
    expect(r.trainer.target).toEqual({ watts: 230 });
  });

  it('takes control back', async () => {
    const { ble } = await start(FTMS);
    ride();
    await r.run(10);
    ble.loseControl();
    r.devices.setLoad({ watts: 200 });
    await r.run(3);
    expect(r.trainer.target).toEqual({ watts: 200 });
  });

  it.each([['ftms'], ['tacx']] as const)('starts a spin-down although the first request failed (%s)', async (service) => {
    const { ble } = await start({ service });
    ride();
    await r.run(10);
    ble.failWrites = 1;
    void r.devices.calibrate();
    await r.run(5);
    expect(r.trainer.spinDown).toBe('faster');
    expect(r.devices.calibration!.step).toBe('faster');
  });

  it('says so when the trainer has no spin-down over Bluetooth', async () => {
    await start({ ...FTMS, noSpinDown: true });
    ride();
    await r.run(10);
    void r.devices.calibrate();
    await r.run(1);
    expect(r.devices.calibration!.step).toBe('noAnswer');
  });

  it.each([['ftms'], ['tacx']] as const)('connects again by itself, with the newest load (%s)', async (service) => {
    const { ble } = await start({ service });
    ride();
    await r.run(10);
    r.devices.setLoad({ watts: 150 });
    await r.run(2);
    ble.inRange = false;
    ble.drop();
    r.devices.setLoad({ watts: 240 });
    await r.run(15);
    expect(r.devices.link.trainer).toBe('lost');
    ble.inRange = true;
    await r.run(8);
    expect(r.devices.link.trainer).toBe('live');
    expect(r.trainer.target).toEqual({ watts: 240 });
  });
});
