import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../src/shared/api';

const fake = vi.hoisted(() => ({
  safe: true, feed: null as unknown, found: async (): Promise<object | null> => null, download: async () => {}, installed: 0, packaged: true,
}));
vi.mock('electron', () => ({
  app: { get isPackaged() { return fake.packaged; } },
  safeStorage: {
    isEncryptionAvailable: () => fake.safe,
    encryptString: (s: string) => Buffer.from(`locked:${s}`),
    decryptString: (b: Buffer) => b.toString().replace('locked:', ''),
  },
}));
vi.mock('electron-updater', () => ({ autoUpdater: {
  on: () => {}, setFeedURL: (f: unknown) => { fake.feed = f; }, checkForUpdates: () => fake.found(), downloadUpdate: () => fake.download(),
  quitAndInstall: () => { fake.installed++; },
} }));
const { Updates } = await import('../src/main/updates');

const KEY = `github_pat_${'a'.repeat(30)}`;
const system = Object.getOwnPropertyDescriptor(process, 'platform')!;
let dir: string;
let told: UpdateStatus[];
const make = () => new Updates(dir, (s) => told.push(s));
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-updates-'));
  told = [];
  Object.assign(fake, { safe: true, feed: null, found: async () => null, download: async () => {}, installed: 0, packaged: true });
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

  it('asks for a key when GitHub hides the releases, keeps it encrypted, and tells when it stops working', async () => {
    fake.found = async () => { throw Object.assign(new Error('Not found'), { statusCode: 404 }); };
    const u = make();
    await u.check();
    expect(u.status).toEqual({ state: 'needsKey' });
    await expect(u.setKey('password')).rejects.toThrow('does not look like');
    fake.safe = false;
    await expect(u.setKey(KEY)).rejects.toThrow('cannot protect');
    fake.safe = true;
    await u.setKey(` ${KEY} `);
    expect(fs.readFileSync(path.join(dir, 'update-key'), 'utf8')).toBe(`locked:${KEY}`);
    expect(fake.feed).toMatchObject({ provider: 'github', private: true, token: KEY });
    expect(u.status).toMatchObject({ state: 'error', message: expect.stringContaining('expired') });
    await u.setKey('');
    expect(fs.existsSync(path.join(dir, 'update-key'))).toBe(false);
    expect(u.status).toEqual({ state: 'needsKey' });
  });

  it('tells trouble with the internet from trouble with the key', async () => {
    fake.found = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
    const u = make();
    await u.check();
    expect(u.status).toMatchObject({ state: 'error', message: expect.stringContaining('internet') });
  });
});
