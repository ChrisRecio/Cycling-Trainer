import fs from 'node:fs';
import path from 'node:path';
import { readAnswer, type GarminRide, type GarminStatus, type UploadResult } from '../shared/garmin';
import type { Ride } from '../shared/rides';
import { BrowserWindowOutside, findBrowser } from './browser';

/** Automated checks talk to a stand-in on the same machine, and never to Garmin. */
const TESTING = !!process.env.CYCLING_TRAINER_TEST_DIR;
const STAND_IN = TESTING ? process.env.CYCLING_TRAINER_TEST_GARMIN : undefined;
const HOME = STAND_IN ?? 'https://connect.garmin.com';
const START = `${HOME}/app/import-data`;
const UPLOAD = '/gc-api/upload-service/upload/.fit';
const LOAD_MS = STAND_IN ? 5000 : 30_000;
const RETRY_MS = 4000;
const OFFLINE = 'Could not reach Garmin Connect. Check your internet connection.';

type Saved = Pick<GarminStatus, 'signedIn' | 'auto' | 'rides'>;

interface Rides {
  ride(id: string): Ride | null;
  fitPath(id: string): string | null;
}

/**
 * Sends rides through Garmin Connect's own website, because Garmin gives individuals no upload access.
 * The rider signs in on Garmin's page, in a window of Edge or Chrome with a profile of its own. Garmin
 * turns away windows made by the app itself, and accepts these. The app never handles the password;
 * the browser keeps the session, encrypted, the way it does for any site.
 */
export class Garmin {
  private readonly file: string;
  private readonly saved: Saved;
  private sending: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  /** Two browsers cannot share the profile, so there is one at a time. */
  private browser: Promise<BrowserWindowOutside> | null = null;
  private signingIn = false;
  private closed = false;
  private readonly profile: string;

  constructor(dataDir: string, private readonly rides: Rides, private readonly tell: (s: GarminStatus) => void) {
    this.file = path.join(dataDir, 'garmin.json');
    this.profile = path.join(dataDir, 'garmin-browser');
    let saved: Partial<Saved> = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Saved>; } catch { /* never used, or unreadable */ }
    this.saved = { signedIn: !!saved.signedIn, auto: saved.auto !== false, rides: saved.rides ?? {} };
  }

  private get available(): boolean { return !TESTING || !!STAND_IN; }

  get status(): GarminStatus {
    const rides: Record<string, GarminRide> = { ...this.saved.rides };
    if (this.sending) rides[this.sending] = { state: 'sending' };
    return { available: this.available, signedIn: this.saved.signedIn, auto: this.saved.auto, rides };
  }

  private changed(): void {
    try {
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { flush: true });
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (e) { console.error('Could not save the Garmin upload list:', e); }
    if (!this.closed) this.tell(this.status);
  }

  setAuto(on: boolean): void { this.saved.auto = !!on; this.changed(); }

  /* ---------- rides ---------- */

  /** A ride was just saved. */
  finished(ride: Pick<Ride, 'id' | 'demo'>): void {
    if (this.available && this.saved.signedIn && this.saved.auto && !ride.demo) this.send(ride.id);
  }

  /** Send a ride once. It stays on the list until it arrives, also when the app closes before that. */
  send(id: string): void {
    const ride = this.rides.ride(id);
    if (!this.available || !ride || ride.demo) return;
    if (this.sending === id || this.saved.rides[id]?.state === 'sent') return;
    this.saved.rides[id] = { state: 'waiting' };
    this.changed();
    this.queue = this.queue.then(() => this.sendNow(id)).catch((e) => console.error('Garmin upload:', e));
  }

  /** Try every ride that is still waiting, such as after a start without internet. */
  sendWaiting(): void {
    if (!this.saved.signedIn) return;
    for (const [id, r] of Object.entries(this.saved.rides)) if (r.state === 'waiting') this.send(id);
  }

  forget(id: string): void {
    if (!this.saved.rides[id]) return;
    delete this.saved.rides[id];
    this.changed();
  }

  private async sendNow(id: string): Promise<void> {
    // Asked for twice, or the ride was deleted while it waited.
    if (this.closed || this.saved.rides[id]?.state !== 'waiting') return;
    if (!this.saved.signedIn) {
      this.saved.rides[id] = { state: 'waiting', message: 'Sign in to Garmin Connect to send it.' };
      this.changed();
      return;
    }
    this.sending = id;
    this.changed();
    let result: UploadResult;
    let fit: Buffer | null = null;
    try {
      const file = this.rides.fitPath(id);
      fit = file ? fs.readFileSync(file) : null;
      result = { kind: 'refused', message: 'This ride could not be found.' };
    } catch (e) {
      result = { kind: 'refused', message: (e as Error).message }; // such as a deleted course, which the FIT file needs
    }
    if (fit) {
      result = await this.upload(fit)
        // An Edge left over from the last run may still hold the profile. It lets go within seconds.
        .catch(() => new Promise((r) => { setTimeout(r, RETRY_MS); }).then(() => this.upload(fit)))
        .catch((e: Error): UploadResult => ({ kind: 'later', message: e.message }));
    }
    this.sending = null;
    if (this.closed) return; // still marked as waiting, for the next start
    if (result.kind === 'signIn') this.saved.signedIn = false;
    if (this.saved.rides[id]) {
      this.saved.rides[id] = result.kind === 'sent' ? { state: 'sent' }
        : result.kind === 'refused' ? { state: 'refused', message: result.message }
          : { state: 'waiting', message: result.kind === 'later' ? result.message : 'Garmin wants you to sign in again.' };
    }
    this.changed();
  }

  private async upload(fit: Buffer): Promise<UploadResult> {
    const b = await this.open(true);
    let result: UploadResult;
    try {
      const page = await this.load(b);
      if (page !== 'signedIn') return page === 'offline' ? { kind: 'later', message: OFFLINE } : { kind: 'signIn' };
      const answer = await b.run<{ status: number; body: string } | null>(
        `(${uploadInPage.toString()})(${JSON.stringify([UPLOAD, fit.toString('base64')])})`);
      result = answer ? readAnswer(answer.status, answer.body) : { kind: 'later', message: OFFLINE };
    } finally {
      await this.shut(b);
    }
    // Its pages open but uploads do not, so start over. Otherwise signing in again would find the same dead session.
    if (result.kind === 'signIn') this.forgetSession();
    return result;
  }

  private async load(b: BrowserWindowOutside): Promise<'signedIn' | 'signedOut' | 'offline'> {
    let onGarmin = false;
    for (const end = Date.now() + LOAD_MS; Date.now() < end && !b.isClosed;) {
      await new Promise((r) => { setTimeout(r, 250); });
      const { url, signedIn } = await look(b);
      if (signedIn) return 'signedIn';
      if (url.startsWith('chrome-error:')) return 'offline';
      onGarmin ||= url.startsWith('http');
    }
    if (b.isClosed) throw new Error('The browser closed before the ride was sent.');
    // A page that never arrived says nothing about being signed in.
    return onGarmin ? 'signedOut' : 'offline';
  }

  /* ---------- signing in ---------- */

  /** Opens Garmin's sign-in page and waits until the rider is through, or has closed the window. */
  async signIn(): Promise<void> {
    if (!this.available || this.signingIn) return;
    this.signingIn = true;
    try {
      await this.queue; // an upload may still be using the browser
      const b = await this.open(false);
      try {
        while (!b.isClosed && !this.saved.signedIn) {
          await new Promise((r) => { setTimeout(r, 500); });
          if ((await look(b)).signedIn) this.saved.signedIn = true;
        }
      } finally { await this.shut(b); }
      this.changed();
      this.sendWaiting();
    } finally { this.signingIn = false; }
  }

  async signOut(): Promise<void> {
    this.saved.signedIn = false;
    this.changed();
    await this.queue;
    this.forgetSession();
  }

  private forgetSession(): void {
    fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  async close(): Promise<void> {
    this.closed = true;
    // It may still be starting. Leaving now would leave it running with nobody to close it.
    await this.browser?.then((b) => b.close(), () => {});
  }

  private async open(minimized: boolean): Promise<BrowserWindowOutside> {
    if (this.closed) throw new Error('The app is closing.');
    const exe = (TESTING && process.env.CYCLING_TRAINER_TEST_BROWSER) || findBrowser();
    if (!exe) throw new Error('This needs Microsoft Edge or Google Chrome, and neither was found on this PC.');
    this.browser = BrowserWindowOutside.open(exe, this.profile, START, minimized);
    return this.browser;
  }

  private async shut(b: BrowserWindowOutside): Promise<void> {
    await b.close();
    this.browser = null;
  }
}

/** Garmin puts this token in its pages only for someone who is signed in. */
const LOOK = `({ url: location.href, signedIn: location.origin === ${JSON.stringify(HOME)} && location.pathname.startsWith('/app')
  && document.readyState !== 'loading' && !!document.querySelector('meta[name="csrf-token"]')?.content })`;
const look = (b: BrowserWindowOutside) => b.run<{ url: string; signedIn: boolean }>(LOOK).catch(() => ({ url: '', signedIn: false }));

/** Runs inside Garmin's page, so it can use nothing from this file. Null when the network failed. */
async function uploadInPage([url, base64]: [string, string]): Promise<{ status: number; body: string } | null> {
  const page = globalThis as unknown as { document: { querySelector(q: string): { content: string } | null } };
  const form = new FormData();
  form.append('file', new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]), 'ride.fit');
  try {
    const r = await fetch(url, {
      method: 'POST', body: form, credentials: 'include', signal: AbortSignal.timeout(60_000),
      headers: { Accept: 'application/json', 'Connect-Csrf-Token': page.document.querySelector('meta[name="csrf-token"]')?.content ?? '' },
    });
    return { status: r.status, body: await r.text() };
  } catch { return null; }
}
