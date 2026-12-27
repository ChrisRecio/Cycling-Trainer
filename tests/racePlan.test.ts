import { describe, expect, it } from 'vitest';
import { adapt, easierThan, settle, wasTooHard } from '../src/shared/adapt';
import { addDays, afterWorkout, cleanProgress, dateOf, layOut, nextRide, planOf, putOff, ridesLeft, type PlanProgress } from '../src/shared/plans';
import { aroundRace, buildRacePlan, layOutRace, RACE_KINDS, type RaceKind } from '../src/shared/racePlan';
import type { SuggestRide } from '../src/shared/suggest';
import { groupOf, LIBRARY } from '../src/shared/workoutLibrary';

const MONDAY = '2026-12-28';
const build = (date: string, kind: RaceKind = 'long', tested = true, weekdays = [1, 3, 5]) => buildRacePlan({ name: 'Race', date, kind }, weekdays, MONDAY, tested)!;
const at = (day: string) => { const d = dateOf(day); d.setHours(12); return d; };

const ride = (day: string, o: Partial<SuggestRide> = {}): SuggestRide => ({
  startedAt: at(day).toISOString(), seconds: 3000, distance: 25000, ascent: 0, kilojoules: 400, demo: false, stats: { weightedPower: 120, best: [], curve: [], powerSeconds: [] }, ...o,
});
const steps = (...shares: number[]) => shares.map((s) => ({ label: 'Interval', seconds: 600, asked: 180, average: Math.round(180 * s) }));
const workout = (day: string, ...shares: number[]) => ride(day, { workout: { id: 'sweet-spot-3x10', name: 'Sweet spot 3 × 10', completed: true, ftpBefore: 200, steps: steps(...shares) } });
const done = (p: PlanProgress, ...keys: string[]) => ({ ...p, done: keys });

describe('a plan built back from a race', () => {
  it('fits any date and kind, with nothing on or after race day and no two rides on one day', () => {
    for (const kind of Object.keys(RACE_KINDS) as RaceKind[]) {
      for (let n = 21; n < 260; n += 5) {
        const date = addDays(MONDAY, n);
        const p = build(date, kind);
        const days = ridesLeft(p).map((r) => p.days![r.key]);
        expect(new Set(days).size, `${kind} ${date}`).toBe(days.length);
        expect(days.every((d) => d >= MONDAY && d < date)).toBe(true);
        expect(days.at(-1)).toBe(addDays(date, -1));
        expect(ridesLeft(p).at(-1)!.workoutId).toBe('openers');
        expect(p.weeks!.flatMap((w) => w.rides).every((id) => LIBRARY.some((w) => w.id === id))).toBe(true);
        expect(cleanProgress(JSON.parse(JSON.stringify(p)))).toEqual(p.skipped!.length ? p : { ...p, skipped: undefined });
      }
    }
  });

  it('builds up, rests every fourth week and gets lighter before the race', () => {
    const { weeks, race } = build('2027-04-11', 'long', false); // a Sunday
    expect(race!.start).toBe(MONDAY);
    expect(weeks!.map((w) => w.focus)).toEqual([
      'Test and base', 'Base', 'Base', 'Base', 'Easy week and test', 'Strength', 'Strength', 'Strength', 'Easy week and test',
      'Race effort', 'Race effort', 'Race effort', 'Lighter', 'Lighter still', 'Race week',
    ]);
    expect(build('2027-04-04', 'long', false).weeks![0]).toMatchObject({ focus: 'Test and base', rides: ['ftp-ramp', 'endurance-45', 'endurance-75'] });
  });

  it('says when there is too little time, and starts later when there is plenty', () => {
    expect(build('2027-01-10')).toBeNull();
    expect(build('2027-01-17').weeks).toHaveLength(3);
    const far = build('2027-12-05');
    expect([far.weeks!.length, far.race!.start]).toEqual([30, '2027-05-10']);
  });

  it('keeps every week in place when the days change', () => {
    const p = layOutRace(build('2027-04-04'), [0, 2, 4], '2026-12-30');
    expect(p.skipped).toEqual(['1.1']);
    expect(['1.2', '1.3', '2.1'].map((k) => p.days![k])).toEqual(['2026-12-30', '2027-01-01', '2027-01-04']);
  });

  it('leaves a ride out rather than put it off to race day', () => {
    const p = putOff(build('2027-04-04'), '14.2', '2027-04-04');
    expect(p.skipped).toContain('14.2');
  });

  it('makes way for the race', () => {
    const { race } = build('2027-04-04');
    expect(aroundRace(race, '2027-04-03')).toBeNull();
    expect(aroundRace(race, '2027-04-04')).toMatchObject({ workoutId: null, reason: expect.stringContaining('race day') });
    expect(aroundRace(race, '2027-04-08')!.workoutId).toBe('recovery-30');
    expect(aroundRace(race, '2027-04-12')).toBeNull();
  });
});

describe('changing a plan to fit how it goes', () => {
  it('has nothing to say when all goes well', () => {
    const p = done(build('2027-04-04'), '1.1');
    expect(adapt(p, [workout('2026-12-29', 1, 1, 0.97)], 200, at('2026-12-30'))).toBeNull();
    expect(adapt({ planId: 'raise-ftp', done: [] }, [], 200, at(MONDAY))).toBeNull(); // no days
  });

  it('moves the most useful missed ride within its week and leaves the race alone', () => {
    const p = build('2027-04-04'); // Tuesday tempo or sweet spot, Thursday easy, Saturday long
    const a = adapt(p, [ride('2026-12-28')], 200, at('2026-12-30'))!;
    expect(a.changes).toEqual([{ workoutId: p.weeks![0].rides[0], day: '2026-12-29', to: { kind: 'moved', day: '2026-12-30' } }]);
    expect(adapt(p, [ride('2026-12-30')], 200, at('2026-12-30'))!.changes[0].to).not.toEqual({ kind: 'moved', day: '2026-12-30' }); // ridden today already
    const late = adapt(p, [ride('2026-12-28')], 200, at('2027-01-04'))!;
    expect(late.changes.map((c) => c.to.kind)).toEqual(['left out', 'left out', 'left out']);
    expect(ridesLeft(late.next).at(-1)).toEqual(ridesLeft(p).at(-1));
    expect(adapt(late.next, [ride('2026-12-28')], 200, at('2027-01-04'))).toBeNull();
  });

  it('carries a plan without a race on from today, and gently after a long break', () => {
    const p = layOut({ planId: 'raise-ftp', done: ['1.1'] }, [1, 3, 5], MONDAY);
    const a = adapt(p, [ride('2026-12-29')], 200, at('2027-01-04'))!;
    expect(ridesLeft(a.next)[0]).toMatchObject({ key: '1.2', workoutId: 'sweet-spot-3x10' });
    expect(a.next.days!['1.2']).toBe('2027-01-05');
    const b = adapt(p, [ride('2026-12-29')], 200, at('2027-01-18'))!;
    expect(b.reason).toMatch(/gently/);
    expect(ridesLeft(b.next)[0]).toMatchObject({ key: '1.2', workoutId: 'sweet-spot-4x8' });
    expect(planOf(cleanProgress(b.next))!.weeks[0].rides).toEqual(['ftp-ramp', 'sweet-spot-4x8', 'endurance-45']);
  });

  it('eases the next hard ride after one that was too hard, once', () => {
    const p = done(build('2027-04-04'), '1.1');
    const hard = workout('2026-12-29', 1, 0.9, 0.8);
    expect(wasTooHard(hard)).toEqual({ missed: 2, of: 3 });
    expect(wasTooHard({ ...hard, demo: true })).toBeNull();
    const a = adapt(p, [hard], 200, at('2026-12-30'))!;
    expect(a.reason).toMatch(/2 of 3 hard steps of Sweet spot 3 × 10\.$/);
    expect(a.changes).toHaveLength(1);
    expect(a.changes[0].to.kind).toBe('swapped');
    expect(adapt(a.next, [hard], 200, at('2026-12-30'))).toBeNull();
    expect(adapt(settle(p, a.cause), [hard], 200, at('2026-12-30'))).toBeNull();
    const again = adapt(p, [hard, workout('2026-12-22', 0.8, 0.8)], 200, at('2026-12-30'))!;
    expect(again.reason).toMatch(/FTP may be set too high/);
    expect(again.changes.length).toBeGreaterThan(1);
  });

  it('eases the next days when far more was ridden than usual', () => {
    const p = done(build('2027-04-04'), '1.1');
    const big = [0, 1, 2].map((n) => ride(addDays('2026-12-27', n), { seconds: 9000, stats: { weightedPower: 180, best: [], curve: [], powerSeconds: [] } }));
    const a = adapt(p, big, 200, at('2026-12-30'))!;
    expect(a.reason).toMatch(/much more than usual/);
    expect(a.changes.every((c) => c.day <= '2027-01-03')).toBe(true);
  });

  it('always steps down to a workout that exists', () => {
    for (const { id } of LIBRARY) {
      const seen = new Set([id]);
      for (let x = easierThan(id); x; x = easierThan(x)) {
        expect(groupOf(x), x).toBeDefined();
        expect(seen.has(x), x).toBe(false);
        seen.add(x);
      }
    }
  });

  it('ticks off a swapped workout', () => {
    const p = done(build('2027-04-04'), '1.1');
    const { next } = adapt(p, [workout('2026-12-29', 0.8)], 200, at('2026-12-30'))!;
    const first = ridesLeft(next).find((r) => next.weeks![r.week].rides.join() !== p.weeks![r.week].rides.join() && !p.weeks![r.week].rides.includes(r.workoutId))!;
    expect(afterWorkout(next, first.workoutId, next.days![first.key]).done).toContain(first.key);
  });
});

describe('a race plan and the calendar', () => {
  it('leaves a plan that begins weeks from now alone when its first workout is ridden today', () => {
    const p = build('2027-12-05'); // starts in May
    const first = ridesLeft(p)[0].workoutId;
    expect(afterWorkout(p, first, MONDAY)).toEqual(p);
    expect(afterWorkout(p, first, addDays(p.race!.start, -1)).done).toEqual(['1.1']); // a day or two early counts
  });

  it('ticks off a ride of this week on another day, also when an earlier week was left unfinished', () => {
    const p = done(build('2027-04-04'), '1.1', '1.2', '2.1', '2.2', '2.3'); // the first long ride was missed
    const { days } = p;
    expect(days!['3.2']).toBe('2027-01-14');
    const id = p.weeks![2].rides[1];
    expect(afterWorkout(p, id, '2027-01-13')).toMatchObject({ done: [...p.done, '3.2'], days: { '3.2': '2027-01-13' } });
  });

  it('goes on with this week when a missed ride was left as it is', () => {
    const p = done(build('2027-04-04'), '1.1', '1.2');
    expect(nextRide(p, '2027-01-02')!.key).toBe('1.3');
    expect(nextRide(p, '2027-01-04')!.key).toBe('2.1');
    expect(nextRide(p, '2027-01-07')!.key).toBe('2.2'); // planned for that day, although 2.1 was missed on Tuesday
    expect(nextRide(p, '2027-01-08')!.key).toBe('2.1');
    const other = layOut({ planId: 'raise-ftp', done: [] }, [1, 3, 5], MONDAY);
    expect(nextRide(other, '2027-01-20')!.key).toBe('1.1'); // other plans wait for you
  });

  it('offers a change again when a ride that was moved is missed too', () => {
    const p = build('2027-04-04');
    const a = adapt(p, [ride('2026-12-28')], 200, at('2026-12-30'))!;
    expect(a.next.days!['1.1']).toBe('2026-12-30');
    const b = adapt(a.next, [ride('2026-12-28')], 200, at('2027-01-04'))!;
    expect(b.changes.filter((c) => c.to.kind === 'left out')).toHaveLength(3);
    const carried = adapt(layOut({ planId: 'raise-ftp', done: [] }, [1, 3, 5], MONDAY), [], 200, at('2027-01-04'))!.next;
    expect(adapt(carried, [], 200, at('2027-01-11'))?.changes[0].to.kind).toBe('moved');
  });
});
