import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../src/shared/api';

const fake = vi.hoisted(() => ({
  feed: null as unknown, found: async (): Promise<object | null> => null, download: async () => {}, installed: 0, packaged: true,
}));
vi.mock('electron', () => ({
  app: { get isPackaged() { return fake.packaged; } },
}));
vi.mock('electron-updater', () => ({ autoUpdater: {
  on: () => {}, setFeedURL: (f: unknown) => { fake.feed = f; }, checkForUpdates: () => fake.found(), downloadUpdate: () => fake.download(),
  quitAndInstall: () => { fake.installed++; },
} }));
const { Updates } = await import('../src/main/updates');

const system = Object.getOwnPropertyDescriptor(process, 'platform')!;
let dir: string;
let told: UpdateStatus[];
const make = () => new Updates(dir, (s) => told.push(s));
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-updates-'));
  told = [];
  Object.assign(fake, { feed: null, found: async () => null, download: async () => {}, installed: 0, packaged: true });
  Object.defineProperty(process, 'platform', { value: 'win32' });
});
afterEach(() => { Object.defineProperty(process, 'platform', system); fs.rmSync(dir, { recursive: true, force: true }); });

describe('looking for a newer version', () => {
  it('does so only in the installed app', async () => {
    fake.packaged = false;
    const u = make();
    await u.check();
    expect(u.status).toEqual({ state: 'off' });
    expect(fake.feed).toBeNull();
  });

  it('downloads one, and installs it only when asked', async () => {
    const u = make();
    await u.check();
    expect(u.status).toEqual({ state: 'latest' });
    u.install();
    expect(fake.installed).toBe(0);
    fake.found = async () => ({ isUpdateAvailable: true, updateInfo: { version: '9.0.0' } });
    await u.check();
    expect(told.map((s) => s.state)).toEqual(['checking', 'latest', 'checking', 'downloading', 'ready']);
    u.install();
    expect(fake.installed).toBe(1);
  });

  it('reads the public releases without a key, and deletes one that an older version kept', async () => {
    fs.writeFileSync(path.join(dir, 'update-key'), 'locked');
    await make().check();
    expect(fake.feed).toEqual({ provider: 'github', owner: 'ChrisRecio', repo: 'Cycling-Trainer' });
    expect(fs.existsSync(path.join(dir, 'update-key'))).toBe(false);
  });

  it('says when it could not look', async () => {
    fake.found = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
    const u = make();
    await u.check();
    expect(u.status).toMatchObject({ state: 'error', message: expect.stringContaining('internet') });
  });
});
