import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileName, keep, patiently, safeId, writeAtomic } from '../src/main/files';
import { Store } from '../src/main/store';
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/api';
import { cleanSettings } from '../src/shared/settings';
import type { Ride } from '../src/shared/rides';

let dir: string;
let store: Store;
const file = (...name: string[]) => path.join(dir, ...name);
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-store-'));
  store = new Store(dir, path.resolve('courses'), file('fit'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

function ride(id: string, startedAt = '2026-12-01T10:00:00.000Z'): Ride {
  const t = Array.from({ length: 60 }, (_, i) => i + 1);
  const same = (v: number) => t.map(() => v);
  return {
    id, courseId: 'mirror-lake', courseName: 'Mirror Lake Loop', startedAt, startDistance: 0, demo: false, distance: 480, seconds: 60,
    ascent: 0, avgPower: 200, avgHr: 140, finished: false, efforts: [],
    samples: { t, wall: t, d: t.map((x) => x * 8), power: same(200), hr: same(140), cadence: same(90), speed: same(8) },
  };
}

describe('damaged files', () => {
  it('lists the other rides when one is damaged', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.endRide(ride('good'));
    fs.writeFileSync(file('rides', 'no-samples.json'), '{"id":"x","startedAt":"2026-01-01T00:00:00Z"}');
    fs.writeFileSync(file('rides', 'no-date.json'), JSON.stringify({ ...ride('y'), startedAt: undefined }));
    fs.writeFileSync(file('rides', 'torn.json'), '{"id":"z"');
    expect(store.rides().map((r) => r.id)).toEqual(['good']);
    expect(said).toHaveBeenCalledTimes(2);
    store.rides();
    expect(said, 'not once more for the same file').toHaveBeenCalledTimes(2);
  });

  it('starts with new settings when the old ones cannot be read, and keeps those', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(store.settings()).toEqual(DEFAULT_SETTINGS);
    fs.writeFileSync(file('settings.json'), '{"ftp":3');
    expect(store.settings()).toEqual(DEFAULT_SETTINGS);
    store.saveSettings(DEFAULT_SETTINGS);
    expect(fs.readFileSync(file('settings-damaged.json'), 'utf8')).toBe('{"ftp":3');
  });

  it('skips workouts and courses that cannot be read', () => {
    fs.writeFileSync(file('workouts', 'a.json'), '{"steps":7}');
    fs.writeFileSync(file('workouts', 'b.json'), 'nothing');
    fs.writeFileSync(file('courses', 'c.json'), '[');
    expect(store.workouts()).toEqual([]);
    expect(store.courses().length).toBeGreaterThan(10);
  });
});

describe('settings', () => {
  it('replaces only what makes no sense', () => {
    const odd = {
      riderKg: 'heavy', bikeKg: 900, ftp: 251.4, paceWkg: 99, units: 'furlongs', hidden: null, volumes: { road: 0.2, bike: 'loud' }, bikeColor: 7,
      bike: 'tank', weather: 'lava', season: { stages: 3 }, weeklyGoal: { unit: 'km', amount: 1e9 }, extra: true,
    };
    const s = cleanSettings(odd);
    expect(s).toMatchObject({
      riderKg: 75, bikeKg: 30, ftp: 251, units: 'metric', hidden: [], bikeColor: DEFAULT_SETTINGS.bikeColor, bike: DEFAULT_SETTINGS.bike,
      weather: 'day', season: null, sound: true, volumes: { ...DEFAULT_SETTINGS.volumes, road: 0.2 },
    });
    expect(s.weeklyGoal.amount).toBeLessThan(1e9);
    expect(s).not.toHaveProperty('extra');
    for (const nothing of [null, undefined, 5, 'x', []]) expect(cleanSettings(nothing)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps every choice a rider can make', () => {
    const mine: Settings = {
      ...DEFAULT_SETTINGS, riderKg: 68.5, drafting: true, units: 'imperial', paceWkg: 2.5, sound: false, graphics: 'light', weather: 'surprise',
      hidden: ['kj'], profileSet: true, courseId: 'mirror-lake', weeklyGoal: { unit: 'rides', amount: 3 },
      devices: [{ kind: 'trainer', via: 'ant', id: '41234', name: 'Trainer 41234' }, { kind: 'heartRate', via: 'ble', id: 'x', name: 'Strap' }],
    };
    expect(store.saveSettings(mine)).toEqual(mine);
    expect(store.settings()).toEqual(mine);
  });

  it('follows one whole device of each kind', () => {
    const trainer = { kind: 'trainer', via: 'ant', id: '1', name: 'One' };
    const devices = [null, 'x', { kind: 'trainer' }, { ...trainer, kind: 'toaster' }, { ...trainer, via: 'post' }, trainer, { ...trainer, id: '2' }];
    expect(cleanSettings({ devices }).devices).toEqual([trainer]);
  });
});

describe('writing files', () => {
  it('waits for a file that is held, but not for a full disk', () => {
    const held = (times: number, code: string) => () => {
      if (times-- > 0) throw Object.assign(new Error(code), { code });
      return 'done';
    };
    expect(patiently(held(1, 'EBUSY'))).toBe('done');
    expect(() => patiently(held(1, 'ENOSPC'))).toThrow('ENOSPC');
  });

  it('replaces a file whole and leaves nothing beside it', () => {
    writeAtomic(file('a.json'), 'one');
    writeAtomic(file('a.json'), 'two');
    expect(fs.readFileSync(file('a.json'), 'utf8')).toBe('two');
    expect(fs.existsSync(file('a.json.tmp'))).toBe(false);
  });

  it('never writes over a picture, and names it for Windows', () => {
    const name = fileName(new Date(2026, 0, 2, 3, 4, 5), 'Up: <the> hill?');
    expect(name).toMatch(/^2026-01-02 030405 Up {2,}the {2,}hill$/);
    expect(path.basename(keep(dir, name, 'jpg', new Uint8Array([1])))).toBe(`${name}.jpg`);
    expect(path.basename(keep(dir, name, 'jpg', new Uint8Array([2])))).toBe(`${name} 2.jpg`);
  });

  it('takes no path for an id', () => {
    for (const bad of ['', '../x', 'a/b', 'a\\b', 'x'.repeat(101)]) expect(() => safeId(bad)).toThrow('Invalid id');
    expect(safeId('ride-1')).toBe('ride-1');
  });

  it('removes what is asked, and no more', () => {
    store.endRide(ride('one'));
    store.endRide(ride('two', '2026-12-02T10:00:00.000Z'));
    store.deleteRide('one');
    expect(store.rides().map((r) => r.id)).toEqual(['two']);
    store.addCourse({ ...store.courses()[0], id: 'mine' });
    expect(store.courses().some((c) => c.id === 'mine')).toBe(true);
    store.deleteCourse('mine');
    expect(store.courses().some((c) => c.id === 'mine')).toBe(false);
  });
});
