// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Course } from '../../src/shared/course';
import { LIBRARY } from '../../src/shared/workoutLibrary';
import type { Workout } from '../../src/shared/workout';
import type { Ride } from '../../src/shared/rides';
import { button, field, fill, launch, listed, press, ridden, settle, text, tick, TRAINER } from './app';
import { bundled } from '../helpers';

vi.mock('../../src/renderer/world/loading', () => ({ loadAhead: vi.fn(), loadWorld: vi.fn() }));
vi.mock('../../src/renderer/ride/rideScreen', () => ({ RideScreen: vi.fn() }));

const mirror = new Course(bundled('mirror-lake'));
afterEach(() => { document.body.innerHTML = ''; });

describe('past rides', () => {
  const race = { level: 'even', riders: 2, results: [
    { name: 'Maya', seconds: 580, wkg: 3 }, { name: 'You', seconds: 600, wkg: 2.9, you: true },
  ] } as unknown as Ride['race'];

  it('say what was ridden and how a race ended', async () => {
    const rides = [{ ...ridden(mirror, { id: 'a', startDistance: 1000, finishDistance: 2500 }), race }, { ...ridden(mirror, { id: 'b' }), demo: true }];
    await launch({}, { rides: rides.map(listed) });
    await press('Past rides');
    const rows = [...document.querySelectorAll('.history-layout > table tbody tr')].map((r) => r.children[1].textContent);
    expect(rows[0]).toMatch(/^Mirror Lake Loop, .*, race: 2nd of 2$/);
    expect(rows[1]).toBe('Mirror Lake Loop (no trainer)');
  });

  it('open in full, with the results of the race', async () => {
    const ride = { ...ridden(mirror), race };
    await launch({}, { rides: [listed(ride)], ride });
    await press('Past rides');
    await press('Summary');
    expect(text('.race-results')).toContain('Maya');
    expect(text()).toContain('Race: 2nd of 2');
    await press('Done');
    expect(text('nav [aria-current=page]')).toBe('Past rides');
  });

  it('say so when one is gone', async () => {
    await launch({}, { rides: [listed(ridden(mirror))], ride: null });
    await press('Past rides');
    await press('Summary');
    expect(text('dialog')).toContain('This ride could not be found.');
  });

  it('are deleted only after asking', async () => {
    let rides = [listed(ridden(mirror))];
    const desk = await launch({}, { rides: async () => rides, deleteRide: async () => { rides = []; } });
    await press('Past rides');
    await press('Delete');
    await press('Delete ride');
    expect(desk.deleteRide).toHaveBeenCalledWith('ride-1');
    expect(text()).toContain('Your rides will be listed here');
  });
});

describe('a ride that shows a higher FTP', () => {
  const strong = ridden(mirror, {}, { power: 300, seconds: 1500 });

  it('offers it, and changes nothing until asked', async () => {
    const desk = await launch({}, { rides: [listed(strong)], ride: strong });
    await press('Past rides');
    await press('Summary');
    expect(text('.ftp-suggestion')).toContain('Yours is set to 200 W');
    expect(desk.saveSettings).not.toHaveBeenCalledWith(expect.objectContaining({ ftp: 285 }));
    await press('Use 285 W');
    expect(text('.ftp-suggestion')).toContain('Your FTP is now 285 W');
    expect(desk.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ ftp: 285 }));
  });

  it('is left alone after a test, a try-out or an old ride', async () => {
    const old = { ...strong, startedAt: '2020-01-01T10:00:00.000Z' };
    for (const ride of [{ ...strong, demo: true }, old]) {
      await launch({}, { rides: [listed(ride)], ride });
      await press('Past rides');
      await press('Summary');
      expect(document.querySelector('.ftp-suggestion')).toBeNull();
    }
  });
});

describe('settings', () => {
  it('keep every change when two are made at once', async () => {
    let done: (() => void)[] = [];
    const desk = await launch();
    await press('Settings');
    desk.saveSettings.mockImplementation((s: object) => new Promise((ok) => { done.push(() => ok(structuredClone(s))); }));
    await tick('Height climbed');
    await fill('Your weight', '68');
    for (const f of done) f();
    await settle();
    done = [];
    await tick('Height climbed');
    expect(desk.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ riderKg: 68, hidden: [] }));
  });

  it('do not take a weight that cannot be', async () => {
    const desk = await launch();
    await press('Settings');
    await fill('Your weight', '5000');
    const [{ riderKg }] = desk.saveSettings.mock.lastCall as [{ riderKg: number }];
    expect(riderKg).toBeLessThan(300);
    expect(field('Your weight').value).toBe(String(riderKg));
  });

  it('ask for the update key only when it is missing, and say when it is wrong', async () => {
    const desk = await launch({}, { setUpdateKey: () => Promise.reject(new Error("Error invoking remote method 'x': Error: This key does not work.")) });
    await press('Settings');
    expect(() => button('Save key')).toThrow('No button');
    const [[onUpdate]] = desk.onUpdate.mock.calls;
    onUpdate({ state: 'needsKey' });
    await fill('GitHub key', 'abc');
    await press('Save key');
    expect(text('dialog')).toMatch(/^This key does not work\./);
  });
});

describe('trainer and sensors', () => {
  it('uses a device that was found, and forgets it again', async () => {
    const desk = await launch();
    await press('Trainer and sensors');
    await press('Search ANT+');
    const [[onAnt]] = desk.onAnt.mock.calls;
    onAnt({ type: 'found', device: TRAINER });
    await settle();
    await press('Use this one');
    expect(desk.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ devices: [TRAINER] }));
    expect(text()).toContain('Tacx Flux 2 over ANT+.');
    await press('Forget');
    expect(desk.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ devices: [] }));
  });

  it('says why the stick cannot be used', async () => {
    const desk = await launch();
    await press('Trainer and sensors');
    const [[onAnt]] = desk.onAnt.mock.calls;
    onAnt({ type: 'status', state: 'error', message: 'Another program is using the stick.' });
    await settle();
    expect(text('.status.lost')).toBe('Another program is using the stick.');
  });

  it('explains a Bluetooth search that found nothing', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      bluetooth: { requestDevice: () => Promise.reject(Object.assign(new Error('cancelled'), { name: 'NotFoundError' })) },
    }));
    await launch();
    await press('Trainer and sensors');
    await press('Search Bluetooth');
    expect(text()).toContain('No Bluetooth device was chosen.');
    vi.unstubAllGlobals();
  });
});

describe('workouts', () => {
  const mine: Workout = { id: 'workout-1', name: 'Hills', description: '', steps: [
    { kind: 'steady', seconds: 600, target: { unit: 'ftp', value: 75 } }, { kind: 'cooldown', seconds: 300, from: { unit: 'ftp', value: 60 }, to: { unit: 'ftp', value: 40 } },
  ] };

  it('are built step by step, with new steps before the cool-down', async () => {
    const desk = await launch({}, { workouts: [mine], saveWorkout: async (w: Workout) => w });
    await press('Workouts');
    await press('Hills');
    await press('Edit');
    await press('Intervals');
    await fill('Work power', '120');
    await press('Save workout');
    const [saved] = desk.saveWorkout.mock.lastCall as [Workout];
    expect(saved.steps.map((s) => s.kind)).toEqual(['steady', 'intervals', 'cooldown']);
    expect(saved.steps[1]).toMatchObject({ on: { target: { unit: 'ftp', value: 120 } } });
  });

  it('keep the same effort when a target goes from percent to watts', async () => {
    const desk = await launch({ ftp: 200 }, { workouts: [mine], saveWorkout: async (w: Workout) => w });
    await press('Workouts');
    await press('Hills');
    await press('Edit');
    await fill('Power, unit', 'watts');
    await press('Save workout');
    const [{ steps: [first] }] = desk.saveWorkout.mock.lastCall as [Workout];
    expect(first).toMatchObject({ target: { unit: 'watts', value: 150 } });
  });

  it('leave the library alone: a copy is edited', async () => {
    const desk = await launch({}, { saveWorkout: async (w: Workout) => w });
    await press('Workouts');
    const own = LIBRARY.find((w) => !w.test)!;
    await press(own.name);
    await press('Copy and edit');
    await press('Save workout');
    const [saved] = desk.saveWorkout.mock.lastCall as [Workout];
    expect(saved.id).not.toBe(own.id);
    expect(saved.name).toBe(`${own.name} (my version)`);
  });

  it('say which files could not be read', async () => {
    await launch({}, { importWorkouts: { added: [], errors: ['a.zwo has no steps.', 'b.fit is not a workout.'] } });
    await press('Workouts');
    await press('Import workouts');
    expect(text('dialog')).toContain('These could not be read: a.zwo has no steps. b.fit is not a workout.');
  });

  it('follow a plan, tick its rides off and stop it', async () => {
    const desk = await launch();
    await press('Workouts');
    await press('Raise your FTP');
    await press('Start plan');
    expect(desk.savePlan).toHaveBeenLastCalledWith(expect.objectContaining({ planId: 'raise-ftp', done: [] }));
    expect(text('.calendar')).toContain('This week');
    document.querySelector<HTMLInputElement>('.plan-ride input')!.click();
    await settle();
    const [{ done }] = desk.savePlan.mock.lastCall as [{ done: string[] }];
    expect(done).toHaveLength(1);
    await press('Stop plan');
    await press('Stop plan');
    expect(desk.savePlan).toHaveBeenLastCalledWith(null);
  });

  it('cannot start a plan with too few days ticked', async () => {
    await launch();
    await press('Workouts');
    await press('Raise your FTP');
    document.querySelector<HTMLInputElement>('.day-picker input:checked')!.click();
    await settle();
    expect(button('Start plan').disabled).toBe(true);
    expect(text('.day-picker')).toContain('Choose 3 days.');
  });
});
