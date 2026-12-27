import { BrowserWindow, session, type Session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { readAnswer, type GarminRide, type GarminStatus, type UploadResult } from '../shared/garmin';
import type { Ride } from '../shared/rides';

/** Automated checks talk to a stand-in on the same machine, and never to Garmin. */
const TESTING = !!process.env.CYCLING_TRAINER_TEST_DIR;
const STAND_IN = TESTING ? process.env.CYCLING_TRAINER_TEST_GARMIN : undefined;
const HOME = STAND_IN ?? 'https://connect.garmin.com';
const START = `${HOME}/app/import-data`;
const UPLOAD = '/gc-api/upload-service/upload/.fit';
const LOAD_MS = STAND_IN ? 3000 : 30_000;
const OFFLINE = 'Could not reach Garmin Connect. Check your internet connection.';

type Saved = Pick<GarminStatus, 'signedIn' | 'auto' | 'rides'>;

interface Rides {
  ride(id: string): Ride | null;
  fitPath(id: string): string | null;
}

/**
 * Sends rides through Garmin Connect's own website, because Garmin gives individuals no upload access.
 * The rider signs in on Garmin's page. The app keeps the browser session that leaves behind, and never
 * handles the password.
 */
export class Garmin {
  private readonly file: string;
  private readonly saved: Saved;
  private sending: string | null = null;
  private queue: Promise<void> = Promise.resolve();
  private signInWindow: BrowserWindow | null = null;
  private worker: BrowserWindow | null = null;
  private closed = false;

  constructor(dataDir: string, private readonly rides: Rides, private readonly tell: (s: GarminStatus) => void) {
    this.file = path.join(dataDir, 'garmin.json');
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
    try {
      const fit = this.rides.fitPath(id);
      result = fit ? await this.upload(fs.readFileSync(fit)) : { kind: 'refused', message: 'This ride could not be found.' };
    } catch (e) {
      result = { kind: 'refused', message: (e as Error).message }; // such as a deleted course, which the FIT file needs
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
    this.worker = this.open(false);
    const { webContents } = this.worker;
    try {
      const page = await this.load(webContents);
      if (page !== 'signedIn') return page === 'offline' ? { kind: 'later', message: OFFLINE } : { kind: 'signIn' };
      const answer = await webContents.executeJavaScript(`(${uploadInPage.toString()})(${JSON.stringify([UPLOAD, fit.toString('base64')])})`) as
        { status: number; body: string } | null;
      const result: UploadResult = answer ? readAnswer(answer.status, answer.body) : { kind: 'later', message: OFFLINE };
      // Its pages open but uploads do not, so start over. Otherwise signing in again would find the same dead session.
      if (result.kind === 'signIn') await this.browser().clearStorageData();
      return result;
    } finally {
      if (this.worker && !this.worker.isDestroyed()) this.worker.destroy();
      this.worker = null;
    }
  }

  private async load(page: Electron.WebContents): Promise<'signedIn' | 'signedOut' | 'offline'> {
    let failed = false;
    page.on('did-fail-load', (_e, code, _text, _url, mainFrame) => { if (mainFrame && code !== -3) failed = true; }); // -3: replaced by another page
    void page.loadURL(START).catch(() => {});
    for (const end = Date.now() + LOAD_MS; Date.now() < end;) {
      await new Promise((r) => { setTimeout(r, 250); });
      if (failed || page.isDestroyed()) return 'offline';
      if (await isSignedIn(page)) return 'signedIn';
    }
    // A page that never arrived says nothing about being signed in.
    return onGarmin(page.getURL()) ? 'signedOut' : 'offline';
  }

  /* ---------- signing in ---------- */

  signIn(parent: BrowserWindow): void {
    if (!this.available) return;
    if (this.signInWindow) { this.signInWindow.focus(); return; }
    const w = this.open(true, parent);
    this.signInWindow = w;
    let checking = false;
    const check = setInterval(() => {
      if (checking) return;
      checking = true;
      void isSignedIn(w.webContents).then((yes) => {
        checking = false;
        if (!yes || w.isDestroyed()) return;
        w.destroy();
        this.saved.signedIn = true;
        this.changed();
        this.sendWaiting();
      });
    }, 500);
    w.on('closed', () => { clearInterval(check); this.signInWindow = null; });
    void w.loadURL(START).catch(() => {});
  }

  async signOut(): Promise<void> {
    this.saved.signedIn = false;
    this.changed();
    await this.browser().clearStorageData();
  }

  close(): void {
    this.closed = true;
    for (const w of [this.signInWindow, this.worker]) if (w && !w.isDestroyed()) w.destroy();
  }

  /* ---------- Garmin's website ---------- */

  /** Garmin's cookies live apart from the app's own pages. Installed copies store them encrypted (see electronFuses). */
  private browser(): Session {
    const s = session.fromPartition('persist:garmin');
    s.setPermissionRequestHandler((_w, _permission, answer) => answer(false));
    return s;
  }

  private open(show: boolean, parent?: BrowserWindow): BrowserWindow {
    const w = new BrowserWindow({
      width: 560, height: 800, show, parent, autoHideMenuBar: true, title: 'Garmin Connect',
      webPreferences: { session: this.browser(), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stay = (e: Electron.Event, url: string) => { if (!onGarmin(url)) e.preventDefault(); };
    w.webContents.on('will-navigate', (e) => stay(e, e.url));
    w.webContents.on('will-redirect', (e) => { if (e.isMainFrame) stay(e, e.url); });
    // There is no address bar, so the title says whose page this is.
    w.on('page-title-updated', (e, title) => {
      e.preventDefault();
      w.setTitle(`${URL.parse(w.webContents.getURL())?.host ?? ''} – ${title}`);
    });
    return w;
  }
}

function onGarmin(url: string): boolean {
  const u = URL.parse(url);
  if (!u) return false;
  return u.origin === STAND_IN || (u.protocol === 'https:' && (u.hostname === 'garmin.com' || u.hostname.endsWith('.garmin.com')));
}

/** Garmin puts this token in its pages only for someone who is signed in. */
async function isSignedIn(page: Electron.WebContents): Promise<boolean> {
  if (page.isDestroyed() || page.isLoadingMainFrame() || URL.parse(page.getURL())?.origin !== HOME) return false;
  return page.executeJavaScript(`location.pathname.startsWith('/app') && !!document.querySelector('meta[name="csrf-token"]')?.content`).catch(() => false);
}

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
