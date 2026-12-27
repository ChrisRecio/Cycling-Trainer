import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecoveredRide } from '../src/shared/api';
import { DEFAULT_SETTINGS } from '../src/shared/api';
import { CALLS } from '../src/shared/channels';
import type { Desktop } from '../src/main/ipc';
import type { Ride } from '../src/shared/rides';

type Listener = (e: object, ...given: unknown[]) => unknown;
const electron = vi.hoisted(() => ({
  handlers: new Map<string, Listener>(), listeners: new Map<string, Listener>(), shown: [] as string[], problem: '', awake: 0,
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, fn: Listener) => electron.handlers.set(name, fn),
    on: (name: string, fn: Listener) => electron.listeners.set(name, fn),
  },
  shell: {
    showItemInFolder: (p: string) => electron.shown.push(p),
    openPath: async (p: string) => { electron.shown.push(p); return electron.problem; },
  },
  powerSaveBlocker: { start: () => { electron.awake++; return 1; }, stop: () => { electron.awake--; } },
}));
const { listen } = await import('../src/main/ipc');
const { RideGuard } = await import('../src/main/rideGuard');
const { Store } = await import('../src/main/store');

const page = { page: 'the app' };
let dir: string;
let picked: string[];
let d: Desktop;
let store: InstanceType<typeof Store>;
const ask = async (name: string, ...given: unknown[]) => electron.handlers.get(name)!(page, ...given);
const tell = (name: string, given: unknown, from: object = page) => electron.listeners.get(name)!(from, given);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-ipc-'));
  picked = [];
  electron.shown.length = 0;
  electron.problem = '';
  store = new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'));
  const guard = new RideGuard(store);
  const spy = () => vi.fn();
  d = {
    store, guard,
    window: { owns: (e: object) => e === page, pickFiles: async () => picked, rideEnded: spy(), reconnectBle: spy() },
    maps: { tile: spy(), find: spy(), route: spy(), heights: async (p: unknown[]) => p.map(() => 100) },
    garmin: { status: 'garmin', finished: spy(), forget: spy(), signIn: spy(), signOut: spy(), setAuto: spy(), send: spy(), sendWaiting: spy() },
    remote: { status: 'remote', set: spy(), pair: spy(), forget: spy(), show: spy() },
    updates: { status: 'updates', check: spy(), setKey: spy(), install: spy() },
    ant: { mode: spy(), setBody: spy(), setLoad: spy(), calibrate: spy() },
  } as unknown as Desktop;
  listen(d);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function ride(id = 'ride-1'): Ride {
  const t = Array.from({ length: 60 }, (_, i) => i + 1);
  const same = (v: number) => t.map(() => v);
  return {
    id, courseId: 'mirror-lake', courseName: 'Mirror Lake Loop', startedAt: '2026-12-01T10:00:00.000Z', startDistance: 0, demo: false,
    distance: 480, seconds: 60, ascent: 0, avgPower: 200, avgHr: 140, finished: false, efforts: [],
    samples: { t, wall: t, d: t.map((x) => x * 8), power: same(200), hr: same(140), cadence: same(90), speed: same(8) },
  };
}

describe('requests from the screens', () => {
  it('answers every call, and only for the app\'s own page', async () => {
    expect([...electron.handlers.keys()].sort()).toEqual([...CALLS].sort());
    for (const name of CALLS) expect(() => electron.handlers.get(name)!({ page: 'another' }), name).toThrow('Not allowed');
    tell('setLoad', { watts: 100 }, {});
    tell('remoteShow', null, {});
    expect(d.ant.setLoad).not.toHaveBeenCalled();
    expect(d.remote.show).not.toHaveBeenCalled();
  });

  it('turns down what makes no sense, before anything is done with it', async () => {
    const bad: [string, ...unknown[]][] = [
      ['saveSettings', null], ['saveSettings', [1]], ['mapTile', 1.5, 0, 0], ['mapTile', 1, -1, 0], ['mapRoute', [0, 0], [200, 0]], ['mapRoute', [0], [0, 0]],
      ['findPlace', 7], ['drawCourse', 'x', 'name', true], ['drawCourse', [[['a', 'b']]], 'name', true], ['drawCourse', [], 'name', 'yes'], ['ride', {}], ['deleteRide', undefined],
      ['saveWorkout', 'w'], ['savePlan', 3], ['beginRide', {}], ['beginRide', { ...ride(), startedAt: 'soon' }], ['logRide', {}, []],
      ['logRide', { ...ride().samples, hr: [1] }, []], ['endRide', { ...ride(), samples: undefined }], ['endRide', { ...ride(), efforts: null }], ['recoveredSeen', 1],
      ['savePhoto', 'jpeg', 'x'], ['garminAuto', 'on'], ['remoteSet', null], ['calibrateAnt', undefined], ['bleReconnect', 'toaster', 'id', 'name'],
    ];
    for (const [name, ...given] of bad) await expect(ask(name, ...given), `${name} ${JSON.stringify(given)}`).rejects.toThrow('cannot do');
    expect(d.guard.riding).toBe(false);
    expect(store.rides()).toEqual([]);
  });

  it('passes on only a load that a trainer could follow', () => {
    for (const bad of [null, 5, {}, { watts: NaN }, { grade: '3' }]) tell('setLoad', bad);
    expect(d.ant.setLoad).not.toHaveBeenCalled();
    tell('setLoad', { watts: 180 });
    tell('setLoad', { grade: 4, air: 0.3, crr: 'x' });
    expect(vi.mocked(d.ant.setLoad).mock.calls).toEqual([[{ watts: 180 }], [{ grade: 4, air: 0.3, crr: undefined }]]);
  });
});

describe('a ride, from its start to its place in the list', () => {
  it('keeps the screen awake, logs, saves and sends it', async () => {
    const r = ride();
    await ask('beginRide', r);
    expect(d.guard.riding).toBe(true);
    expect(electron.awake).toBe(1);
    await ask('installUpdate');
    expect(d.updates.install, 'never during a ride').not.toHaveBeenCalled();
    await ask('logRide', r.samples, r.efforts, undefined, undefined);
    await ask('logRide', r.samples, r.efforts, null, [['a', 0, 1]]);
    expect(await ask('endRide', r)).toMatchObject({ fitPath: expect.stringMatching(/\.fit$/) });
    expect(electron.awake).toBe(0);
    expect(d.garmin.finished).toHaveBeenCalledWith(r);
    expect(await ask('rides')).toHaveLength(1);
    expect(await ask('ride', 'ride-1')).toEqual(r);
    expect(await ask('showFit', 'ride-1')).toBe(true);
    expect(await ask('showFit', 'ride-2')).toBe(false);
    expect(electron.shown).toHaveLength(1);
    await ask('installUpdate');
    expect(d.updates.install).toHaveBeenCalledOnce();
    await ask('deleteRide', 'ride-1');
    expect(d.garmin.forget).toHaveBeenCalledWith('ride-1');
    expect(await ask('rides')).toEqual([]);
  });

  it('does not send a ride too short to keep', async () => {
    expect(await ask('endRide', { ...ride(), seconds: 10 })).toBeNull();
    expect(d.garmin.finished).not.toHaveBeenCalled();
  });

  it('sends a ride that was cut off once the rider leaves it there', async () => {
    const cutOff = { ride: ride(), run: null } satisfies RecoveredRide;
    d.guard.recovered = cutOff;
    expect(await ask('recovered')).toBe(cutOff);
    await ask('recoveredSeen', true);
    expect(d.garmin.finished).not.toHaveBeenCalled();
    d.guard.recovered = cutOff;
    await ask('recoveredSeen', false);
    expect(d.garmin.finished).toHaveBeenCalledWith(cutOff.ride);
    expect(await ask('recovered')).toBeNull();
  });

  it('finds a ride the last crash cut off, and survives failing to', async () => {
    store.beginRide(ride());
    store.logRide(ride().samples, []);
    d.guard.recover();
    expect(d.guard.recovered?.ride.id).toBe('ride-1');
    vi.spyOn(store, 'recover').mockImplementation(() => { throw new Error('disk'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    d.guard.recover();
    expect(d.guard.recovered?.ride.id).toBe('ride-1');
    vi.restoreAllMocks();
  });
});

describe('files the rider picks or makes', () => {
  it('imports a route, or says why not', async () => {
    expect(await ask('importGpx')).toEqual({});
    const good = path.join(dir, 'hill.gpx');
    const points = Array.from({ length: 80 }, (_, i) => `<trkpt lat="${44 + i * 0.0001}" lon="-74"><ele>${100 + i}</ele></trkpt>`).join('');
    fs.writeFileSync(good, `<gpx><trk><trkseg>${points}</trkseg></trk></gpx>`);
    picked = [good];
    const { course } = await ask('importGpx') as { course: { id: string; name: string } };
    expect(course.name).toBe('hill');
    expect((await ask('courses') as { id: string }[]).some((c) => c.id === course.id)).toBe(true);
    await ask('deleteCourse', course.id);
    fs.writeFileSync(good, 'nothing');
    expect(await ask('importGpx')).toEqual({ error: 'This is not a GPX file.' });
  });

  it('imports the good workouts and names the bad ones', async () => {
    fs.writeFileSync(path.join(dir, 'easy.zwo'), '<workout_file><workout><SteadyState Duration="600" Power="0.6"/></workout></workout_file>');
    fs.writeFileSync(path.join(dir, 'broken.zwo'), 'x');
    picked = [path.join(dir, 'broken.zwo'), path.join(dir, 'easy.zwo')];
    const { added, errors } = await ask('importWorkouts') as { added: { id: string; name: string }[]; errors: string[] };
    expect(added.map((w) => w.name)).toEqual(['easy']);
    expect(errors).toEqual(['broken: This is not a Zwift workout file.']);
    expect(await ask('workouts')).toHaveLength(1);
    await ask('saveWorkout', { ...added[0], name: 'Easier' });
    expect(await ask('workouts')).toMatchObject([{ name: 'Easier' }]);
    await ask('deleteWorkout', added[0].id);
    expect(await ask('workouts')).toEqual([]);
  });

  it('keeps a drawn route only when asked', async () => {
    const legs = [[[-74, 44], [-74, 44.01]], [[-74, 44.01], [-74, 44.02]]];
    const before = (await ask('courses') as unknown[]).length;
    expect(await ask('drawCourse', legs, 'Mine', false)).toMatchObject({ name: 'Mine' });
    expect(await ask('courses')).toHaveLength(before);
    await ask('drawCourse', legs, 'Mine', true);
    expect(await ask('courses')).toHaveLength(before + 1);
  });

  it('saves pictures and opens their folders', async () => {
    expect(await ask('savePhoto', new Uint8Array([0xff, 0xd8, 0xff]), 'Lake')).toMatch(/Lake\.jpg$/);
    expect(await ask('saveClip', new TextEncoder().encode('0000ftypisom'), 'Lake')).toMatch(/Lake\.mp4$/);
    await ask('showPhotos');
    await ask('showClips');
    expect(electron.shown).toHaveLength(2);
    electron.problem = 'No program opens it.';
    await expect(ask('showPhotos')).rejects.toThrow('No program');
  });
});

describe('everything else', () => {
  it('goes to the part that looks after it', async () => {
    expect(await ask('settings')).toEqual(DEFAULT_SETTINGS);
    await ask('saveSettings', { ...DEFAULT_SETTINGS, riderKg: 70 });
    expect(d.ant.setBody).toHaveBeenCalledWith(expect.objectContaining({ riderKg: 70 }));
    expect(await ask('plan')).toBeNull();
    expect(await ask('savePlan', null)).toBeNull();
    expect([await ask('updateStatus'), await ask('garminStatus'), await ask('remoteStatus')]).toEqual(['updates', 'garmin', 'remote']);
    const passed: [string, unknown[], unknown][] = [
      ['mapTile', [3, 1, 2], d.maps.tile], ['findPlace', ['Jay'], d.maps.find], ['mapRoute', [[0, 0], [1, 1]], d.maps.route],
      ['checkForUpdate', [], d.updates.check], ['setUpdateKey', ['key'], d.updates.setKey],
      ['garminSignIn', [], d.garmin.signIn], ['garminSignOut', [], d.garmin.signOut], ['garminAuto', [true], d.garmin.setAuto],
      ['garminSend', ['ride-1'], d.garmin.send], ['garminSendWaiting', [], d.garmin.sendWaiting],
      ['remoteSet', [true], d.remote.set], ['remotePair', [false], d.remote.pair], ['remoteForget', ['p'], d.remote.forget],
      ['calibrateAnt', [true], d.ant.calibrate], ['bleReconnect', ['trainer', 'id', 'Flux'], d.window.reconnectBle],
    ];
    for (const [name, given, fn] of passed) {
      await ask(name, ...given);
      expect(fn, name).toHaveBeenCalledWith(...given);
    }
    for (const name of ['antScan', 'antConnect', 'antStop']) await ask(name);
    expect(vi.mocked(d.ant.mode).mock.calls.flat()).toEqual(['scan', 'connect', 'off']);
    tell('remoteShow', null);
    expect(d.remote.show).toHaveBeenCalledWith(null);
  });
});
