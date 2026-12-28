import { describe, expect, it } from 'vitest';
import { actionFor, keyHints, type KeyState } from '../src/renderer/ride/keys';
import { phoneState } from '../src/renderer/ride/forPhone';
import { RideState } from '../src/renderer/ride/rideState';
import { Course } from '../src/shared/course';
import { LIBRARY } from '../src/shared/workoutLibrary';
import { RideSession } from '../src/shared/session';
import { WorkoutRun } from '../src/shared/workout';
import { rideTime, usualEffort } from '../src/shared/rideTime';
import { bundled, straight } from './helpers';

const plain: KeyState = {
  demo: false, paused: false, racing: false, inWorkout: false, adjustable: false, inRamp: false, pace: false, trail: false, canTuck: false,
  locked: false,
};
const press = (key: string, state: Partial<KeyState> = {}, e: { repeat?: boolean; ctrlKey?: boolean } = {}) =>
  actionFor({ key, repeat: false, ctrlKey: false, ...e }, { ...plain, ...state });

describe('the keys during a ride', () => {
  it('give the arrows to the workout first, then to the held power, then to the try-out', () => {
    const all = { adjustable: true, inWorkout: true, locked: true, demo: true };
    expect(press('ArrowUp', all)).toBe('harder');
    expect(press('ArrowUp', { locked: true, demo: true })).toBe('lockUp');
    expect(press('ArrowDown', { demo: true })).toBe('demoDown');
    expect(press('ArrowUp')).toBeNull();
  });

  it('leave a paused workout and Ctrl combinations alone', () => {
    expect(press('n', { adjustable: true, paused: true })).toBeNull();
    expect(press('n', { adjustable: true }, { ctrlKey: true })).toBeNull();
    expect(press('N', { adjustable: true })).toBe('skip');
  });

  it('do some things once however long they are held', () => {
    expect(press('u', {}, { repeat: true })).toBe('held');
    expect(press('c', {}, { repeat: true })).toBe('camera');
  });

  it('are listed only while they do something', () => {
    const names = (s: Partial<KeyState>) => keyHints({ ...plain, ...s }).map(([, what]) => what);
    expect(names({})).toContain('turn around');
    expect(names({ racing: true })).not.toContain('turn around');
    expect(names({ adjustable: true, inWorkout: true })).toContain('next step');
    expect(names({ inWorkout: true })).not.toContain('hold power');
  });
});

describe('what a paired phone shows', () => {
  const course = new Course(bundled('mirror-lake'));
  const view = (workout: WorkoutRun | null, demo = false) => {
    const session = new RideSession({
      course, laps: 1, workout, botCount: 0, ftp: 200, ghost: null, body: { riderKg: 75, bikeKg: 9, cda: 0.32, crr: 0.005 },
      header: { id: 'r', courseId: 'mirror-lake', courseName: 'x', startedAt: new Date().toISOString(), startDistance: 0, demo, laps: 1 },
    });
    for (let i = 0; i < 30; i++) session.tick(1, { power: 180, cadence: 90, hr: 0 });
    const state = new RideState({ session, plan: null, demo });
    return { session, state, plan: null, demo, junction: null, reminder: null, canTuck: false, tucked: false };
  };

  it('has the numbers, with a dash for a heart rate nobody measures', () => {
    expect(phoneState(view(null))).toMatchObject({ watts: '180', cadence: '90', heart: '--', goal: null, holding: false, paused: false });
  });

  it('shows the held power as the goal and lets it be changed', () => {
    const v = view(null);
    expect(phoneState(v).can).not.toContain('harder');
    v.state.lock.watts = 210;
    expect(phoneState(v)).toMatchObject({ holding: true, goal: { value: '210 W' } });
    expect(phoneState(v).can).toContain('harder');
  });

  it('shows the step of a workout, and offers nothing but the way on while paused', () => {
    const v = view(new WorkoutRun(LIBRARY.find((w) => !w.test)!, 200));
    const shown = phoneState(v);
    expect(shown.goal!.value).toMatch(/^\d+ W$/);
    expect(shown.can).toEqual(expect.arrayContaining(['skip', 'minute', 'hold']));
    expect(shown.can).not.toContain('lock');
    v.session.paused = true;
    expect(phoneState(v).can).toEqual(['resume', 'camera', 'end']);
  });
});

describe('the time a stretch takes', () => {
  const rider = { riderKg: 75, bikeKg: 9, cda: 0.32, crr: 0.005, ftp: 200 };
  const flat = straight(20000, () => 0);
  it('grows with the hill and shrinks with fitness', () => {
    const whole = { start: 0, finish: 20000 };
    const time = rideTime(rider, flat, whole);
    expect(time).toBeGreaterThan(1800);
    expect(rideTime({ ...rider, ftp: 300 }, flat, whole)).toBeLessThan(time);
    expect(rideTime(rider, flat, { start: 0, finish: 10000 })).toBeCloseTo(time / 2, -2);
  });

  it('decides the effort: less of your FTP the longer it is', () => {
    expect(usualEffort(rider, flat, { start: 0, finish: 5000 })).toBeGreaterThan(usualEffort(rider, flat, { start: 0, finish: 20000 }));
  });
});
