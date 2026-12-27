import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { addDays, afterWorkout, cleanProgress, layOut, mondayOf, moveRide, PLANS, putOff, ridesLeft, ridesMissed, ridesThisWeek, tick, type PlanProgress } from '../src/shared/plans';
import { WorkoutRun } from '../src/shared/workout';
import { LIBRARY } from '../src/shared/workoutLibrary';
import { parseZwo } from '../src/shared/zwo';

const file = (body: string, head = '') => `<workout_file><author>A</author><name>Tue &amp; Thu</name><description><![CDATA[Hard <day>]]></description>${head}<sportType>bike</sportType><tags/><workout>${body}</workout></workout_file>`;
const read = (body: string, head?: string) => parseZwo(file(body, head), 'fallback', 'w1');
const ftp = (value: number) => ({ unit: 'ftp', value });

describe('Zwift workout files', () => {
  it('reads every kind of step', () => {
    const w = read(`
      <Warmup Duration="600" PowerLow="0.25" PowerHigh="0.75" pace="0"><textevent timeoffset="10" message="a > b"/></Warmup>
      <!-- <SteadyState Duration="1" Power="9"/> -->
      <SteadyState Duration="300.4" Power="0.885"></SteadyState>
      <IntervalsT Repeat="5" OnDuration="60" OffDuration="30" OnPower="1.2" OffPower="0.5" Cadence="90"/>
      <IntervalsT Repeat='2' OnDuration='60' OffDuration='30' PowerOnLow='1.0' PowerOnHigh='1.1' PowerOffLow='0.4' PowerOffHigh='0.6'/>
      <Ramp Duration="120" PowerLow="0.6" PowerHigh="1.0"/>
      <FreeRide Duration="240" FlatRoad="1" ftptest="1"/>
      <Cooldown Duration="300" PowerLow="0.3" PowerHigh="0.6"/>`);
    expect(w).toMatchObject({ id: 'w1', name: 'Tue & Thu', description: 'Hard <day>' });
    expect(w.test).toBeUndefined();
    expect(w.steps).toEqual([
      { kind: 'warmup', seconds: 600, from: ftp(25), to: ftp(75) },
      { kind: 'steady', seconds: 300, target: ftp(89) },
      { kind: 'intervals', repeat: 5, on: { seconds: 60, target: ftp(120) }, off: { seconds: 30, target: ftp(50) } },
      { kind: 'intervals', repeat: 2, on: { seconds: 60, target: ftp(105) }, off: { seconds: 30, target: ftp(50) } },
      { kind: 'change', seconds: 120, from: ftp(60), to: ftp(100) },
      { kind: 'free', seconds: 240 },
      { kind: 'cooldown', seconds: 300, from: ftp(60), to: ftp(30) },
    ]);
  });

  it.each([
    ['<gpx></gpx>', /not a Zwift/],
    [file(''), /no workout steps/],
    [file('<SteadyState Duration="60"/>'), /no power/],
    [file('<SteadyState Power="0.6"/>'), /no time/],
    [file('<Teleport Duration="60"/>'), /does not know: Teleport/],
    [file('<SteadyState Duration="60" Power="0.6"/>').replace('>bike<', '>run<'), /running/],
    [file('<SteadyState Duration="60" Power="0.6"/>'.repeat(301)), /more than 300/],
  ])('explains what is wrong with a file it cannot use', (xml, message) => {
    expect(() => parseZwo(xml, 'x', 'w1')).toThrow(message);
  });
});

describe('training plans', () => {
  it('only uses workouts from the library, three a week', () => {
    for (const p of PLANS) for (const w of p.weeks) {
      expect(w.rides).toHaveLength(3);
      for (const id of w.rides) expect(LIBRARY.some((x) => x.id === id), id).toBe(true);
    }
  });

  it('moves on as workouts are finished, in any order within the week', () => {
    let p: PlanProgress = { planId: 'raise-ftp', done: [] };
    p = afterWorkout(p, 'endurance-60');
    p = afterWorkout(p, 'endurance-60'); // asked for again only next week
    p = afterWorkout(p, 'vo2-5x3');
    expect(p.done).toEqual(['1.3']);
    p = afterWorkout(afterWorkout(p, 'sweet-spot-3x10'), 'ftp-ramp');
    expect(ridesThisWeek(p).map((r) => r.key)).toEqual(['2.1', '2.2', '2.3']);
    for (let i = 0; i < 40 && ridesThisWeek(p).length; i++) p = afterWorkout(p, ridesThisWeek(p)[0].workoutId);
    expect(p.done).toHaveLength(18);
    expect(ridesThisWeek(p)).toEqual([]);
  });

  describe('on days', () => {
    const start = (from: string, done: string[] = []) => layOut({ planId: 'first-month', done }, [5, 1, 3], from);

    it('lays rides out on the chosen days, a plan week to a calendar week', () => {
      const p = start('2026-12-28'); // a Monday
      expect(p.weekdays).toEqual([1, 3, 5]);
      expect(['1.1', '1.2', '1.3', '2.1', '4.3'].map((k) => p.days![k])).toEqual(['2026-12-29', '2026-12-31', '2027-01-02', '2027-01-05', '2027-01-23']);
      // From Thursday there is no room for three rides, so the plan begins next Monday.
      expect(start('2026-12-31').days!['1.1']).toBe('2027-01-05');
      expect(start('2026-12-31', ['1.1']).days).toMatchObject({ 1.2: '2026-12-31', 1.3: '2027-01-02', 2.1: '2027-01-05' });
      expect(mondayOf('2027-01-03')).toBe('2026-12-28');
      expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
    });

    it('goes by the calendar once rides are moved', () => {
      const p = moveRide(start('2026-12-28'), '1.3', '2026-12-28');
      expect(ridesLeft(p)[0].key).toBe('1.3');
      expect(ridesMissed(p, '2026-12-30').map((r) => r.key)).toEqual(['1.3', '1.1']);
      const later = layOut(p, p.weekdays!, '2026-12-30');
      expect(ridesMissed(later, '2026-12-30')).toEqual([]);
      expect(later.days!['1.1']).toBe('2027-01-05');
    });

    it('pushes along whatever is on the day a ride is put off to', () => {
      const p = putOff(moveRide(start('2026-12-28'), '1.2', '2026-12-30'), '1.1', '2026-12-30');
      expect(['1.1', '1.2', '1.3'].map((k) => p.days![k])).toEqual(['2026-12-30', '2026-12-31', '2027-01-02']);
    });

    it('ticks off the ride of the day and shows it on the day it was done', () => {
      const p = moveRide(start('2026-12-28'), '2.1', '2026-12-28'); // endurance-45 is also ride 1.3
      const done = afterWorkout(p, 'endurance-45', '2026-12-28');
      expect(done.done).toEqual(['2.1']);
      const early = afterWorkout(start('2026-12-28'), 'recovery-30', '2026-12-28');
      expect([early.done, early.days!['1.1']]).toEqual([['1.1'], '2026-12-28']);
    });

    it('shows a ride ticked ahead of its day as done today', () => {
      const p = tick(start('2026-12-28'), '1.2', '2026-12-28');
      expect([p.done, p.days!['1.2']]).toEqual([['1.2'], '2026-12-28']);
      expect(tick(p, '1.2', '2026-12-28').done).toEqual([]);
    });

    it('drops days that make no sense', () => {
      expect(cleanProgress({ planId: 'first-month', done: [], weekdays: [0, 2, 2, 4], days: { 1.1: '2026-12-28', 1.2: 'soon', 9.9: '2026-12-28' } }))
        .toEqual({ planId: 'first-month', done: [], weekdays: [0, 2, 4], days: { 1.1: '2026-12-28' } });
      expect(cleanProgress({ planId: 'first-month', done: [], weekdays: [1] })).toEqual({ planId: 'first-month', done: [] });
    });
  });

  it('keeps its place between starts and ignores damage', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    const store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
    expect(store.plan()).toBeNull();
    store.savePlan({ planId: 'first-month', done: ['1.2', '9.9', '1.2'] });
    expect(store.plan()).toEqual({ planId: 'first-month', done: ['1.2'] });
    store.savePlan(null);
    expect(store.plan()).toBeNull();
    expect(cleanProgress({ planId: 'gone', done: [] })).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('counts a workout once only the cool-down is left', () => {
    const w = LIBRARY.find((x) => x.id === 'recovery-30')!;
    const run = new WorkoutRun(w, 200);
    const ride = (seconds: number) => { for (let i = 0; i < seconds; i++) run.tick(1, { power: 100, cadence: 90 }, true); };
    ride(1490);
    expect(run.record()).toMatchObject({ id: 'recovery-30', mainDone: false });
    ride(20);
    expect(run.record()).toMatchObject({ mainDone: true, completed: false });
  });
});
