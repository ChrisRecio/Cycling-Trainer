import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GarminStatus } from '../src/shared/garmin';
import type { Ride } from '../src/shared/rides';

const HOME = 'http://127.0.0.1:9';
/** What the page in the browser shows, and what Garmin answers to an upload. */
const site = vi.hoisted(() => ({
  page: { url: '', signedIn: false }, answer: null as { status: number; body: string } | null, broken: 0, opened: 0, closed: 0, sent: 0, gone: false,
}));
vi.mock('../src/main/browser', () => ({
  findBrowser: () => 'edge',
  BrowserWindowOutside: {
    open: async () => {
      if (site.broken-- > 0) throw new Error('The profile is in use.');
      site.opened++;
      return {
        get isClosed() { return site.gone; },
        run: async (code: string) => {
          if (code.startsWith('({ url')) return site.page;
          site.sent++;
          return site.answer;
        },
        close: async () => { site.closed++; },
      };
    },
  },
}));

const OK = { status: 201, body: JSON.stringify({ detailedImportResult: { successes: [], failures: [] } }) };
let dir: string;
let told: GarminStatus[];
let Garmin: typeof import('../src/main/garmin').Garmin;
const rides = {
  ride: (id: string) => (id === 'missing' ? null : { id, demo: id === 'demo' } as Ride),
  fitPath: (id: string): string | null => {
    if (id === 'no-course') throw new Error('The course for this ride was deleted, so its FIT file cannot be made.');
    return id === 'no-file' ? null : path.join(dir, 'ride.fit');
  },
};
const make = () => new Garmin(dir, rides, (s) => told.push(s));
const settle = async (g: InstanceType<typeof Garmin>, id: string, state: string) => {
  await vi.waitFor(() => expect(g.status.rides[id]?.state).toBe(state), { timeout: 15_000 });
  return g.status.rides[id];
};

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-garmin-'));
  fs.writeFileSync(path.join(dir, 'ride.fit'), 'fit');
  told = [];
  Object.assign(site, { page: { url: `${HOME}/app/import-data`, signedIn: true }, answer: OK, broken: 0, opened: 0, closed: 0, sent: 0, gone: false });
  vi.stubEnv('CYCLING_TRAINER_TEST_DIR', dir);
  vi.stubEnv('CYCLING_TRAINER_TEST_GARMIN', HOME);
  vi.resetModules();
  ({ Garmin } = await import('../src/main/garmin'));
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

async function signedIn(): Promise<InstanceType<typeof Garmin>> {
  const g = make();
  await g.signIn();
  return g;
}

describe('sending rides to Garmin Connect', () => {
  it('sends a finished ride once, and remembers it after a restart', async () => {
    const g = await signedIn();
    expect(g.status).toMatchObject({ available: true, signedIn: true, auto: true });
    g.finished({ id: 'a', demo: false });
    expect(await settle(g, 'a', 'sent')).toEqual({ state: 'sent' });
    expect(told.some((s) => s.rides.a?.state === 'sending')).toBe(true);
    g.send('a');
    await g.close();
    expect(site.sent).toBe(1);
    expect(site.closed).toBe(site.opened);
    expect(make().status.rides).toEqual({ a: { state: 'sent' } });
  });

  it('leaves out try-outs, unknown rides, and all of them when that is switched off', async () => {
    const g = await signedIn();
    g.finished({ id: 'demo', demo: true });
    g.send('demo');
    g.send('missing');
    g.setAuto(false);
    g.finished({ id: 'a', demo: false });
    expect(g.status.rides).toEqual({});
    g.forget('never sent');
  });

  it('keeps a ride waiting without internet, and sends it later', async () => {
    const g = await signedIn();
    site.page = { url: 'chrome-error://chromewebdata/', signedIn: false };
    g.send('a');
    await vi.waitFor(() => expect(g.status.rides.a).toMatchObject({ state: 'waiting', message: expect.stringContaining('internet') }), { timeout: 10_000 });
    site.page = { url: `${HOME}/app/import-data`, signedIn: true };
    g.sendWaiting();
    await settle(g, 'a', 'sent');
  });

  it('says why Garmin or this PC would not take a ride', async () => {
    const g = await signedIn();
    site.answer = { status: 400, body: JSON.stringify({ detailedImportResult: { successes: [], failures: [{ messages: [{ code: 1, content: 'Bad file' }] }] } }) };
    g.send('a');
    expect(await settle(g, 'a', 'refused')).toMatchObject({ message: expect.stringContaining('Bad file') });
    g.send('no-course');
    expect(await settle(g, 'no-course', 'refused')).toMatchObject({ message: expect.stringContaining('deleted') });
    g.send('no-file');
    expect(await settle(g, 'no-file', 'refused')).toMatchObject({ message: 'This ride could not be found.' });
    g.forget('a');
    expect(g.status.rides.a).toBeUndefined();
  });

  it('asks the rider to sign in again once Garmin has ended the session', async () => {
    const g = await signedIn();
    fs.mkdirSync(path.join(dir, 'garmin-browser'));
    site.answer = { status: 401, body: '' };
    g.send('a');
    await vi.waitFor(() => expect(g.status.signedIn).toBe(false), { timeout: 10_000 });
    expect(g.status.rides.a).toMatchObject({ state: 'waiting', message: expect.stringContaining('sign in again') });
    expect(fs.existsSync(path.join(dir, 'garmin-browser')), 'the dead session is gone').toBe(false);
    g.sendWaiting();
    g.send('b');
    await vi.waitFor(() => expect(g.status.rides.b).toMatchObject({ message: 'Sign in to Garmin Connect to send it.' }));
    site.answer = OK;
    await g.signIn();
    await settle(g, 'a', 'sent');
    await settle(g, 'b', 'sent');
  });

  it('tries again when an old browser still holds the profile', async () => {
    const g = await signedIn();
    site.broken = 1;
    g.send('a');
    await settle(g, 'a', 'sent');
  });

  it('stops signing in when the rider closes the window, and signs out', async () => {
    const g = make();
    site.page = { url: `${HOME}/sign-in`, signedIn: false };
    const asked = g.signIn();
    await g.signIn(); // a second press does nothing
    site.gone = true;
    await asked;
    expect(g.status.signedIn).toBe(false);
    expect(site.opened).toBe(1);
    Object.assign(site, { gone: false, page: { url: `${HOME}/app`, signedIn: true } });
    await g.signIn();
    await g.signOut();
    expect(g.status.signedIn).toBe(false);
  });

  it('starts nothing once the app is closing', async () => {
    const g = await signedIn();
    await g.close();
    g.send('a');
    await new Promise((r) => { setTimeout(r, 50); });
    expect(site.sent).toBe(0);
    expect(make().status.rides.a, 'it goes out at the next start').toEqual({ state: 'waiting' });
  });

  it('never reaches Garmin from a check without a stand-in', async () => {
    vi.stubEnv('CYCLING_TRAINER_TEST_GARMIN', undefined);
    vi.resetModules();
    const g = new (await import('../src/main/garmin')).Garmin(dir, rides, () => {});
    await g.signIn();
    g.send('a');
    expect(g.status).toMatchObject({ available: false, rides: {} });
    expect(site.opened).toBe(0);
  });
});
