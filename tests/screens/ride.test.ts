// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Course } from '../../src/shared/course';
import type { Ride } from '../../src/shared/rides';
import type { RideScreenOptions } from '../../src/renderer/ride/rideState';
import { LIBRARY } from '../../src/shared/workoutLibrary';
import { button, fill, launch, listed, press, ridden, settle, text, TRAINER } from './app';
import { bundled } from '../helpers';

/** The ride screens that were opened, instead of a real one that needs a graphics card. */
const opened = vi.hoisted(() => [] as RideScreenOptions[]);
const world = vi.hoisted(() => ({ fails: '' }));
vi.mock('../../src/renderer/world/loading', () => ({
  loadAhead: vi.fn(),
  loadWorld: vi.fn(async () => { if (world.fails) throw new Error(world.fails); return {}; }),
}));
vi.mock('../../src/renderer/ride/rideScreen', () => ({
  RideScreen: class {
    constructor(o: RideScreenOptions) { opened.push(o); }
    async start() {}
  },
}));

const mirror = new Course(bundled('mirror-lake'));
const placid = new Course(bundled('ironman-lake-placid'));
const HOME = { courseId: 'mirror-lake', devices: [TRAINER] };

/** Presses a button that opens the ride, and waits for it. */
async function go(name: string): Promise<RideScreenOptions> {
  await press(name);
  await vi.waitFor(() => { if (!opened.length) throw new Error('not riding yet'); });
  await settle();
  return opened.at(-1)!;
}

/** Ends the ride that is open. */
async function end(o: RideScreenOptions, ride: Ride): Promise<void> {
  o.onDone(ride);
  await vi.waitFor(() => { if (!document.querySelector('main.summary')) throw new Error('no summary yet'); });
}

beforeEach(() => { opened.length = 0; world.fails = ''; });
afterEach(() => { document.body.innerHTML = ''; });

describe('a new ride', () => {
  it('is set up as chosen', async () => {
    await launch({ ...HOME, courseId: 'ironman-lake-placid', ftp: 230, riderKg: 68 });
    await fill('Which part', 'The last 10');
    await fill('Race simulated riders', 'Stronger');
    const { session, demo } = await go('Ride');
    expect(demo).toBe(false);
    expect(session.finish - session.start).toBeCloseTo(10000, -1);
    expect(session.toRide()).toMatchObject({ courseId: 'ironman-lake-placid', ftp: 230, scene: { body: { riderKg: 68 } } });
    expect(session.racing).toBe(true);
  });

  it('races the past ride that was picked', async () => {
    const past = ridden(mirror, { id: 'ride-9' });
    await launch(HOME, { rides: [listed(past)], ride: past });
    await fill('Race a past ride', new Date(past.startedAt).toLocaleDateString(undefined, { dateStyle: 'medium' }).slice(0, 3));
    const { session } = await go('Ride');
    expect(session.ghost).not.toBeNull();
  });

  it('gives a workout the whole course, without a race or a plan', async () => {
    await launch({ ...HOME, courseId: 'ironman-lake-placid' });
    await fill('Which part', 'The last 10');
    await fill('Race simulated riders', 'Stronger');
    await press('Workouts');
    const { session, plan } = await go('Start test');
    expect(session.workout!.workout.id).toBe(LIBRARY[0].id);
    expect([session.start, session.racing, plan]).toEqual([0, false, null]);
  });

  it('comes back to the menu with the reason when it cannot start', async () => {
    world.fails = 'land-mirror-lake is damaged.';
    await launch(HOME);
    await press('Ride');
    await vi.waitFor(() => expect(text('dialog')).toContain('The ride could not start: land-mirror-lake is damaged.'));
    await press('OK');
    expect(button('Ride').disabled).toBe(false);
  });
});

describe('the end of a ride', () => {
  it('shows the ride, and goes back to where it came from', async () => {
    const ride = ridden(mirror);
    const desk = await launch(HOME, { endRide: { fitPath: 'x.fit' } });
    await end(await go('Ride'), ride);
    expect(desk.endRide).toHaveBeenCalledWith(ride);
    expect(text()).toContain('Mirror Lake Loop');
    expect(text()).toContain('Saved.');
    expect(text('.stats')).toContain('200avg watts');
    await press('Done');
    expect(text('nav [aria-current=page]')).toBe('Ride');
  });

  it('keeps a ride that could not be saved on screen, to try again', async () => {
    const endRide = vi.fn().mockRejectedValueOnce(new Error('The disk is full.')).mockResolvedValue({ fitPath: 'x.fit' });
    await launch(HOME, { endRide });
    await end(await go('Ride'), ridden(mirror));
    expect(text()).toContain('The ride could not be saved: The disk is full.');
    expect(text()).toContain('it keeps a backup');
    expect(() => button('Show FIT file')).toThrow('No button');
    await press('Try saving again');
    await vi.waitFor(() => expect(text()).toContain('Saved.'));
    expect(endRide).toHaveBeenCalledTimes(2);
  });

  it('shows the summary even when the list of rides cannot be read again', async () => {
    const rides = vi.fn().mockResolvedValueOnce([]).mockRejectedValue(new Error('locked'));
    await launch(HOME, { endRide: { fitPath: 'x.fit' }, rides });
    await end(await go('Ride'), ridden(mirror));
    expect(text()).toContain('Saved.');
  });

  it('says when a ride was too short to keep, or came without its FIT file', async () => {
    const endRide = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ fitPath: null, fitError: 'Documents is read-only.' });
    await launch(HOME, { endRide });
    const o = await go('Ride');
    await end(o, ridden(mirror, {}, { seconds: 40 }));
    expect(text()).toContain('under 30 seconds');
    expect(() => button('Delete ride')).toThrow('No button');
    await end(o, ridden(mirror));
    await vi.waitFor(() => expect(text()).toContain('but not its FIT file: Documents is read-only.'));
  });

  it('ticks a finished workout off in the plan, but not a try-out', async () => {
    const [{ id, name }] = LIBRARY;
    const plan = { planId: 'raise-ftp', done: [] };
    const desk = await launch(HOME, { endRide: { fitPath: 'x.fit' }, plan });
    const workout = { id, name, completed: true, mainDone: true, ftpBefore: 200 } as Ride['workout'];
    const o = await go('Ride');
    await end(o, { ...ridden(mirror), demo: true, workout });
    expect(desk.savePlan).not.toHaveBeenCalled();
    await press('Done');
    o.onDone({ ...ridden(mirror), workout });
    await vi.waitFor(() => expect(desk.savePlan).toHaveBeenCalledOnce());
  });
});

describe('a ride that was cut off', () => {
  const cut = ridden(placid, { startDistance: 20000, finishDistance: 45000, ftp: 260 });

  it('carries on from where it stopped, as the same rider', async () => {
    const desk = await launch({ ...HOME, ftp: 200 }, { recovered: { ride: cut, run: null } });
    expect(text('dialog')).toContain('Your last ride was cut off');
    const { session } = await go('Carry on riding');
    expect(session.distance).toBeCloseTo(cut.samples.d.at(-1)!, 0);
    expect(session.toRide()).toMatchObject({ id: cut.id, ftp: 260, startDistance: 20000, finishDistance: 45000 });
    expect(desk.recoveredSeen).toHaveBeenCalledWith(true);
  });

  it('can be left as it is', async () => {
    const desk = await launch(HOME, { recovered: { ride: cut, run: null } });
    await press('Leave it there');
    expect(desk.recoveredSeen).toHaveBeenCalledWith(false);
    expect(opened).toHaveLength(0);
  });

  it('cannot go on when its route is gone', async () => {
    await launch(HOME, { recovered: { ride: { ...cut, courseId: 'deleted' }, run: null } });
    expect(() => button('Carry on riding')).toThrow('No button');
    await press('OK');
  });
});
