import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { DEFAULT_SETTINGS } from '../src/shared/api';
import { cleanLook, DEFAULT_LOOK, drawnLook } from '../src/shared/riderLook';

const newStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-look-'));
  return { dir, store: new Store(path.join(dir, 'data'), path.resolve('courses'), path.join(dir, 'fit'), path.join(dir, 'photos')) };
};

describe('your look in the ride', () => {
  it('keeps good choices and replaces broken ones', () => {
    const mine = { ...DEFAULT_LOOK, body: 'f', jersey: 'hoops', helmet: 'timetrial', jerseyColor: '#AA0011', skin: 'brown', hair: 'red' };
    expect(cleanLook(mine)).toEqual({ ...mine, jerseyColor: '#aa0011' });
    expect(cleanLook({ jersey: 'tuxedo', jerseyColor: 'red', trimColor: 5, helmet: null, skin: {}, body: 1 })).toEqual(DEFAULT_LOOK);
    for (const v of [undefined, null, 'x', []]) expect(cleanLook(v)).toEqual(DEFAULT_LOOK);
  });

  it('turns choices into numbers to draw with', () => {
    expect(drawnLook({ ...DEFAULT_LOOK, jerseyColor: '#ff8000', body: 'f' })).toMatchObject({ jersey: 0xff8000, female: true, design: 'band' });
  });

  it('is saved, and settings from before it existed get the usual look', () => {
    const { dir, store } = newStore();
    fs.writeFileSync(path.join(dir, 'data', 'settings.json'), JSON.stringify({ riderKg: 80 }));
    expect(store.settings()).toMatchObject({ riderKg: 80, look: DEFAULT_LOOK });
    store.saveSettings({ ...DEFAULT_SETTINGS, look: { ...DEFAULT_LOOK, jersey: 'sash' } });
    expect(store.settings().look.jersey).toBe('sash');
  });
});

describe('ride photos', () => {
  const picture = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);

  it('are named after the time and the course, and never replace each other', () => {
    const { dir, store } = newStore();
    const at = new Date(2026, 11, 27, 9, 5, 7);
    const first = store.savePhoto(picture, 'Hill: up/down?', at);
    const second = store.savePhoto(picture, 'Hill: up/down?', at);
    expect(path.relative(dir, first)).toBe(path.join('photos', '2026-12-27 090507 Hill  up down.jpg'));
    expect(path.basename(second)).toBe('2026-12-27 090507 Hill  up down 2.jpg');
    expect(new Uint8Array(fs.readFileSync(second))).toEqual(picture);
  });

  it('refuses anything that is not a JPEG', () => {
    expect(() => newStore().store.savePhoto(new Uint8Array([1, 2, 3]), 'x')).toThrow('not a picture');
  });

  it('have clips of replays beside them, in a folder of their own', () => {
    const { dir, store } = newStore();
    const clip = new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]);
    expect(path.relative(dir, store.saveClip(clip, 'Hill', new Date(2026, 11, 27, 9, 5, 7)))).toBe(path.join('data', 'clips', '2026-12-27 090507 Hill.mp4'));
    expect(() => store.saveClip(picture, 'Hill')).toThrow('not a video');
  });
});
