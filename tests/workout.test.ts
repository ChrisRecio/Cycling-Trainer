import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { DEFAULT_SETTINGS } from '../src/shared/api';
import { RideSession } from '../src/shared/session';
import { blocksOf, cleanWorkout, lengthOf, previewBlocks, WorkoutRun, type RunEvent, type Workout } from '../src/shared/workout';
import { groupOf, LIBRARY } from '../src/shared/workoutLibrary';
import { straight } from './helpers';

const find = (id: string) => LIBRARY.find((w) => w.id === id)!;
const mine: Workout = {
  id: 'workout-1', name: 'Mine', description: '', steps: [
    { kind: 'warmup', seconds: 100, from: { unit: 'ftp', value: 50 }, to: { unit: 'ftp', value: 100 } },
    { kind: 'intervals', repeat: 2, on: { seconds: 60, target: { unit: 'watts', value: 250 } }, off: { seconds: 30, target: { unit: 'ftp', value: 50 } } },
    { kind: 'cooldown', seconds: 60, from: { unit: 'ftp', value: 60 }, to: { unit: 'ftp', value: 40 } },
  ],
};
/** Ride with a power that may depend on the target. */
function go(run: WorkoutRun, seconds: number, power: (target: number | null) => number, riding = true, lost = false): RunEvent[] {
  const events: RunEvent[] = [];
  for (let i = 0; i < seconds * 10 && !run.done; i++) {
    const p = power(run.target);
    events.push(...run.tick(0.1, { power: p, cadence: p ? 88 : 0, lost }, riding));
  }
  return events;
}
const follow = (t: number | null) => t ?? 200;

describe('workout targets', () => {
  it('scales percentages with FTP and leaves fixed watts alone', () => {
    const at = (ftp: number) => blocksOf(mine, ftp).map((b) => [b.from, b.to]);
    expect(at(200)).toEqual([[100, 200], [250, 250], [100, 100], [250, 250], [100, 100], [120, 80]]);
    expect(at(300)).toEqual([[150, 300], [250, 250], [150, 150], [250, 250], [150, 150], [180, 120]]);
    expect(lengthOf(blocksOf(mine, 200))).toBe(340);
  });

  it('has a sound library', () => {
    expect(new Set(LIBRARY.map((w) => w.id)).size).toBe(LIBRARY.length);
    expect(groupOf('vo2-5x3')).toBe('VO2 max');
    for (const w of LIBRARY) {
      const blocks = previewBlocks(w, 250);
      blocks.slice(1).forEach((b, i) => expect(b.start).toBe(blocks[i].end));
      expect(lengthOf(blocks) / 60).toBeGreaterThan(15);
      expect(lengthOf(blocks) / 60).toBeLessThan(140);
      expect(blocks[0].label).toBe('Warm-up');
      expect(blocks.at(-1)!.label).toBe('Cool-down');
      if (!w.test) expect(cleanWorkout(w)).toEqual(w);
    }
  });

  it('brings typed values into range and never lets a custom workout set an FTP', () => {
    const w = cleanWorkout({ ...mine, name: '  ', test: 'ramp', steps: [
      { kind: 'steady', seconds: 0, target: { unit: 'ftp', value: 9999 } }, { kind: 'free', seconds: 60, scored: true },
      { kind: 'ramp', start: 100, add: 0, seconds: 60 },
    ] });
    expect(w).toEqual({ id: 'workout-1', name: 'My workout', description: '', steps: [
      { kind: 'steady', seconds: 5, target: { unit: 'ftp', value: 300 } }, { kind: 'free', seconds: 60 },
    ] });
    expect(() => cleanWorkout({ ...mine, steps: [] })).toThrow(/step/);
  });
});

describe('riding a workout', () => {
  it('ramps the warm-up, moves through the steps and finishes', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 50, follow);
    expect(run.target).toBe(150);
    expect(run.command).toEqual({ watts: 150 });
    const events = go(run, 400, follow);
    expect(events.map((e) => e.type)).toEqual(['block', 'block', 'block', 'block', 'block', 'done']);
    expect(run.command).toBeNull();
    expect(run.record()).toMatchObject({ id: 'workout-1', mainDone: true, name: 'Mine', completed: true, ftpBefore: 200 });
  });

  it('waits when the rider stops pedalling and eases the load back in', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 120, follow);
    go(run, 60, () => 0);
    expect(run.holding).toBe(true);
    expect(run.time).toBeCloseTo(123, 0);
    expect(run.command).toEqual({ watts: 125 });
    go(run, 3, follow);
    expect((run.command as { watts: number }).watts).toBeCloseTo(188, -1);
    go(run, 5, follow);
    expect(run.command).toEqual({ watts: 250 });
  });

  it('keeps what each step asked for and what was ridden, the unfinished one too', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 100, follow);
    go(run, 60, () => 230);
    go(run, 20, follow);
    const { steps } = run.record();
    expect(steps!.map((s) => s.label)).toEqual(['Warm-up', 'Interval 1 of 2', 'Recover']);
    expect(steps![0]).toMatchObject({ seconds: 100, asked: 150 });
    expect(steps![1]).toMatchObject({ seconds: 60, asked: 250 });
    expect(steps![1].average).toBeCloseTo(230, -1);
    expect(steps![2].seconds).toBeCloseTo(20, -1);
    go(run, 500, follow);
    expect(run.record().steps).toHaveLength(6);
  });

  it('averages each step on its own, without the waiting', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 100.5, follow);
    expect(run.previous).toMatchObject({ label: 'Warm-up' });
    expect(run.previous!.average).toBeCloseTo(150, 0);
    expect(run.average).toBeNull();
    go(run, 20, () => 240); go(run, 60, () => 0); go(run, 10, () => 260);
    expect(run.askedAverage).toBeCloseTo(250, 5);
    // The first three seconds without pedalling count, the rest is waiting.
    expect(run.average!).toBeCloseTo((20.5 * 240 + 10 * 260) / 33.5, -1);
    go(run, 40, () => 250);
    expect(run.previous!.label).toBe('Interval 1 of 2');
  });

  it('stands still while the ride is paused or the trainer cannot be heard', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 20, follow);
    const { time } = run;
    go(run, 30, follow, false);
    go(run, 30, () => 0, true, true);
    expect(run.time).toBe(time);
  });

  it('skips, stretches and scales steps without losing its place', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 40, follow);
    run.extend(60);
    expect(run.remaining).toBeCloseTo(120, 5);
    expect(run.left).toBeCloseTo(run.blocks.at(-1)!.end - run.time, 5);
    run.setScale(1.1);
    expect(run.skip()).toEqual([{ type: 'block' }]);
    expect(run.target).toBe(275);
    expect(run.remaining).toBeCloseTo(60, 5);
    run.setScale(9);
    expect(run.scale).toBe(1.5);
    run.setScale(1);
    expect(run.blocks.slice(1).map((b) => [b.from, b.to])).toEqual(blocksOf(mine, 200).slice(1).map((b) => [b.from, b.to]));
    run.blocks.slice(1).forEach((b, i) => expect(b.start).toBeCloseTo(run.blocks[i].end, 5));
    go(run, 400, follow);
    expect(run.done).toBe(true);
    expect(run.left).toBeNull();
    // 120 of 340 seconds were left out, too many for the plan.
    expect(run.record()).toMatchObject({ completed: false, mainDone: false });
  });

  it('still counts when only the cool-down is left out', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 281, follow);
    expect(run.skip()).toEqual([{ type: 'done' }]);
    expect(run.record()).toMatchObject({ completed: true, mainDone: true });
  });

  it('leaves the load to the road while the hold is off', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 50, follow);
    run.hold = false;
    expect(run.command).toBeNull();
    expect(run.target).toBe(150);
  });

  it('keeps tests as they were written', () => {
    const run = new WorkoutRun(find('ftp-ramp'), 200);
    expect(run.left).toBeNull(); // nobody knows when a ramp ends
    run.setScale(1.2); run.extend(60);
    expect(run.skip()).toEqual([]);
    expect(run.blocks).toEqual(blocksOf(find('ftp-ramp'), 200));
    expect(run.save()).toBeNull();
  });

  it('carries on from where it was cut off', () => {
    const run = new WorkoutRun(mine, 200);
    go(run, 110, follow);
    run.setScale(0.9);
    const back = WorkoutRun.restore(JSON.parse(JSON.stringify(run.save())));
    expect(back.target).toBe(225);
    expect(back.remaining).toBeCloseTo(run.remaining, 5);
    go(run, 400, follow); go(back, 400, follow);
    expect(back.record()).toEqual(run.record());
    expect(back.time).toBeCloseTo(run.time, 5);
  });

  it('runs inside a ride and is kept with it', () => {
    const run = new WorkoutRun(mine, 200);
    const s = new RideSession({
      course: straight(9000, () => 100), laps: 1, botCount: 0, ftp: 200, ghost: null, workout: run, body: { riderKg: 75, bikeKg: 9, cda: 0.32, crr: 0.005 },
      header: { id: 'r', courseId: 'test', courseName: 'Test', startedAt: '2026-12-26T15:00:00Z', startDistance: 0, demo: false },
    });
    for (let i = 0; i < 100; i++) s.tick(0.1, { power: 0, cadence: 0, hr: 0 });
    expect(run.time).toBe(0);
    for (let i = 0; i < 3500; i++) s.tick(0.1, { power: follow(run.target), cadence: 90, hr: 140 });
    expect(s.workoutEvents.at(-1)).toEqual({ type: 'done' });
    expect(s.toRide().workout).toMatchObject({ id: 'workout-1', mainDone: true, name: 'Mine', completed: true, ftpBefore: 200 });
  });
});

describe('20-minute FTP test', () => {
  const effortStart = () => {
    const run = new WorkoutRun(find('ftp-20-minute'), 200);
    while (!run.block.scored) go(run, 1, follow);
    return run;
  };

  it('takes 95% of the 20-minute average and ignores the rest', () => {
    const run = effortStart();
    expect(run.command).toEqual({ grade: 1 });
    const events = [...go(run, 600, () => 270), ...go(run, 605, () => 250)];
    expect(events).toContainEqual({ type: 'ftp', ftp: 247 });
    expect(run.record()).toMatchObject({ test: 'ftp20', ftpBefore: 200, ftpAfter: 247, completed: false });
  });

  it('gives nothing when stopped early', () => {
    const run = effortStart();
    expect(go(run, 1100, () => 300)).toEqual([]);
    expect(run.record().ftpAfter).toBeUndefined();
  });

  it('counts a break as zero watts, but not a lost signal', () => {
    const paused = effortStart();
    go(paused, 600, () => 260); go(paused, 300, () => 260, false); go(paused, 605, () => 260);
    expect(paused.result).toBeCloseTo(260 * 0.95 * 0.8, 0);
    const lost = effortStart();
    go(lost, 600, () => 260); go(lost, 300, () => 0, true, true); go(lost, 605, () => 260);
    expect(lost.result).toBe(247);
    const coasting = effortStart();
    go(coasting, 600, () => 260); go(coasting, 605, () => 0);
    expect(coasting.result).toBeCloseTo(124, -1);
  });
});

describe('ramp FTP test', () => {
  const upTo = (watts: number) => {
    const run = new WorkoutRun(find('ftp-ramp'), 200);
    while (!(run.inRamp && run.target === watts)) go(run, 1, follow);
    return run;
  };

  it('ends when the rider stops, at 75% of the best minute, and cools down', () => {
    const run = upTo(340);
    go(run, 30, follow);
    const events = go(run, 8, () => 0);
    // The best minute is half at 320 W and half at 340 W.
    const ftp = (events.find((e) => e.type === 'ftp') as { ftp: number }).ftp;
    expect(ftp).toBeGreaterThanOrEqual(246);
    expect(ftp).toBeLessThanOrEqual(248);
    expect(run.block.label).toBe('Cool-down');
    expect(run.remaining).toBeGreaterThan(350);
    go(run, 400, follow);
    expect(run.done).toBe(true);
  });

  it('ends when the power falls well short, but not for a short dip', () => {
    const run = upTo(300);
    go(run, 5, () => 150); go(run, 3, follow);
    expect(run.inRamp).toBe(true);
    go(run, 11, () => 150);
    expect(run.inRamp).toBe(false);
    expect(run.result).toBe(210); // the minute at 280 W
  });

  it('does not end when the signal drops', () => {
    const run = upTo(300);
    go(run, 60, () => 0, true, true);
    expect(run.inRamp).toBe(true);
    expect(run.result).toBeNull();
  });

  it('gives no result before a full minute', () => {
    const run = upTo(100);
    go(run, 20, follow);
    expect(run.endRamp()).toEqual([{ type: 'block' }]);
    expect(run.result).toBeNull();
  });
});

describe('saved workouts', () => {
  it('keeps, changes and deletes them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-'));
    const store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
    store.saveWorkout(mine);
    store.saveWorkout({ ...mine, name: 'Better' });
    fs.writeFileSync(path.join(dir, 'data', 'workouts', 'broken.json'), '{"steps":3}');
    expect(store.workouts()).toEqual([{ ...mine, name: 'Better' }]);
    store.deleteWorkout(mine.id);
    expect(store.workouts()).toEqual([]);
    expect(store.settings().weeklyGoal).toEqual({ unit: 'hours', amount: 0 });
    expect(store.saveSettings({ ...store.settings(), weeklyGoal: { unit: 'rides', amount: 99 } }).weeklyGoal).toEqual({ unit: 'rides', amount: 14 });
    expect(() => store.saveWorkout({ ...mine, id: '../x' })).toThrow();
    expect(store.saveSettings({ ...DEFAULT_SETTINGS, ftp: 247.4 }).ftp).toBe(247);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
