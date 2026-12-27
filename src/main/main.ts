import { app, BrowserWindow, dialog, ipcMain, Menu, powerSaveBlocker, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEVICE_KINDS, DEVICE_NAMES, type AntEvent, type RecoveredRide, type SavedDevice, type Settings } from '../shared/api';
import type { TrainerData, TrainerLoad } from '../shared/fec';
import type { Stretch } from '../shared/roads';
import { drawnCourse, drawnPoints, type Leg, type LonLat } from '../shared/drawn';
import { parseGpx } from '../shared/gpx';
import type { Ride, RideHeader, RideSamples } from '../shared/rides';
import type { SegmentEffort } from '../shared/segments';
import type { PlanProgress } from '../shared/plans';
import type { RemoteState } from '../shared/remote';
import type { RunState, Workout } from '../shared/workout';
import { parseWorkoutFile, WORKOUT_FILES } from '../shared/workoutFiles';
import { AntStick, type AntDevice } from './ant/stick';
import { openStick } from './ant/usb';
import { Garmin } from './garmin';
import { Maps } from './maps';
import { Remote } from './remote';
import { Store } from './store';
import { Updates } from './updates';

const TEST_DIR = process.env.CYCLING_TRAINER_TEST_DIR; // keeps automated tests away from real rides
if (TEST_DIR) app.setPath('userData', path.join(TEST_DIR, 'data'));
if (!app.requestSingleInstanceLock()) app.quit();

let win: BrowserWindow | null = null;
let store: Store;
let updates: Updates;
let garmin: Garmin;
let remote: Remote;
const maps = new Maps();
/** The ride the last crash cut off, until the rider has answered. A screen that crashes before that asks again. */
let recovered: RecoveredRide | null = null;
let riding = false;
let awake: number | null = null;

/* ---------- ANT+ ---------- */

let stick: AntStick | null = null;
let wanted: 'off' | 'scan' | 'connect' = 'off';
let retry: ReturnType<typeof setTimeout> | null = null;
let queue: Promise<void> = Promise.resolve();

const send = (e: AntEvent) => { if (win && !win.isDestroyed()) win.webContents.send('ant', e); };
const label = (d: AntDevice) => `${DEVICE_NAMES[d.kind]} ${d.id}`;

/** Requests run one at a time, because the stick can only follow one conversation. */
function antMode(mode: typeof wanted): Promise<void> {
  wanted = mode;
  if (retry) clearTimeout(retry);
  retry = null;
  queue = queue.then(() => applyAnt(mode));
  return queue;
}

async function applyAnt(mode: typeof wanted): Promise<void> {
  if (mode !== wanted) return; // a newer request replaced this one
  const devices = store.settings().devices.filter((d) => d.via === 'ant');
  if (mode === 'off' || (mode === 'connect' && !devices.length)) {
    await stick?.close().catch(() => {});
    stick = null;
    send({ type: 'status', state: 'off' });
    return;
  }
  try {
    if (!stick) {
      stick = new AntStick(await openStick());
      const mine = stick;
      mine.on('found', (d: AntDevice) => send({ type: 'found', device: { kind: d.kind, via: 'ant', id: String(d.id), name: label(d) } }));
      mine.on('data', (data: TrainerData, kind: SavedDevice['kind']) => send({ type: 'data', kind, data }));
      mine.on('calibration', (page: Uint8Array) => send({ type: 'calibration', page: [...page] }));
      mine.on('signal', (kind: SavedDevice['kind'], live: boolean) => send({ type: 'signal', kind, live }));
      mine.on('lost', (e: Error) => {
        if (stick !== mine) return;
        void mine.close().catch(() => {});
        stick = null;
        fail(e);
      });
    }
    if (mode === 'scan') await stick.scan();
    else {
      const { riderKg, bikeKg } = store.settings();
      await stick.connect(devices.map((d) => ({ kind: d.kind, id: Number(d.id) })), { riderKg, bikeKg });
    }
    send({ type: 'status', state: mode === 'scan' ? 'scanning' : 'connected' });
  } catch (e) {
    await stick?.close().catch(() => {});
    stick = null;
    fail(e as Error);
  }
}

function fail(e: Error): void {
  for (const kind of DEVICE_KINDS) send({ type: 'signal', kind, live: false });
  send({ type: 'status', state: 'error', message: e.message });
  const mode = wanted;
  if (mode !== 'off' && !retry) retry = setTimeout(() => { retry = null; void antMode(mode); }, 4000);
}

/* ---------- window ---------- */

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440, height: 860, minWidth: 1024, minHeight: 640, show: false,
    backgroundColor: '#10201d', title: 'Cycling Trainer',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, // keep riding while another window is in front
    },
  });
  win.once('ready-to-show', () => { if (!TEST_DIR) win?.maximize(); win?.show(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.on('close', (e) => {
    if (!riding) return;
    e.preventDefault();
    void askToClose();
  });
  win.webContents.on('render-process-gone', (_e, { reason }) => {
    if (reason === 'clean-exit' || !win) return;
    rideOver();
    recoverRide();
    // Start the screens again, unless they keep failing.
    crashes = [...crashes.filter((t) => t > Date.now() - 60_000), Date.now()];
    if (crashes.length <= 3) win.webContents.reload();
    else dialog.showErrorBox('Cycling Trainer keeps stopping', 'Your ride is saved. Close the app and start it again.');
  });
  win.webContents.on('before-input-event', (e, key) => {
    if (key.type !== 'keyDown' || key.key !== 'F11' || !win) return;
    e.preventDefault();
    win.setFullScreen(!win.isFullScreen());
  });

  let pick: ((id: string) => void) | null = null;
  let known: { id: string; name: string } | null = null;
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault(); // the list keeps growing until something is picked
    pick = callback;
    if (known) {
      const { id, name } = known;
      const d = devices.find((x) => x.deviceId === id) ?? devices.find((x) => x.deviceName === name);
      if (d) { callback(d.deviceId); pick = null; }
      return;
    }
    win?.webContents.send('ble-found', devices.map((d) => ({ id: d.deviceId, name: d.deviceName })));
  });
  ipcMain.removeAllListeners('ble-pick');
  ipcMain.on('ble-pick', (_e, id: string) => { known = null; pick?.(id); pick = null; });

  ipcMain.removeHandler('bleReconnect');
  ipcMain.handle('bleReconnect', async (_e, kind: SavedDevice['kind'], id: string, name: string) => {
    known = { id, name };
    const giveUp = setTimeout(() => { pick?.(''); pick = null; }, 20_000);
    try {
      // Chromium opens Bluetooth only after a click. The rider chose this device with one before.
      await win?.webContents.executeJavaScript(`window.reconnectBle(${JSON.stringify(kind)})`, true);
    } finally {
      clearTimeout(giveUp);
      known = null;
    }
  });

  void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

let crashes: number[] = [];
let asking = false;

async function askToClose(): Promise<void> {
  if (asking || !win) return;
  asking = true;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', message: 'End your ride and close?', detail: 'The ride is saved up to this point.',
    buttons: ['End and save', 'Keep riding'], defaultId: 1, cancelId: 1, noLink: true,
  });
  asking = false;
  if (response !== 0 || !win) return;
  if (!riding) { win.close(); return; }
  closing = true;
  win.webContents.send('end-ride');
  // A screen still busy drawing may not answer in time. The log on disk has all but the last few seconds.
  setTimeout(() => {
    if (!win) return;
    rideOver();
    recoverRide();
    win.destroy();
  }, 10_000);
}
let closing = false;

function rideOver(): void {
  riding = false;
  if (awake !== null) powerSaveBlocker.stop(awake);
  awake = null;
}

function recoverRide(): void {
  try { recovered = store.recover() ?? recovered; } catch (e) { console.error('Could not recover the last ride:', e); }
}

function registerIpc(): void {
  const handle = <A extends unknown[], R>(name: string, fn: (...args: A) => R) =>
    ipcMain.handle(name, (_e, ...args) => fn(...(args as A)));

  handle('settings', () => store.settings());
  handle('saveSettings', (s: Settings) => {
    const saved = store.saveSettings(s);
    stick?.setBody(saved);
    return saved;
  });
  handle('courses', () => store.courses());
  handle('importGpx', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import a GPX route', properties: ['openFile'], filters: [{ name: 'GPX route', extensions: ['gpx'] }],
    });
    if (r.canceled || !r.filePaths[0]) return {};
    try {
      const file = r.filePaths[0];
      const course = parseGpx(fs.readFileSync(file, 'utf8'), path.basename(file, path.extname(file)), `gpx-${randomUUID()}`);
      store.addCourse(course);
      return { course };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });
  handle('mapTile', (zoom: number, x: number, y: number) => maps.tile(zoom, x, y));
  handle('findPlace', (words: string) => maps.find(words));
  handle('mapRoute', (from: LonLat, to: LonLat) => maps.route(from, to));
  handle('drawCourse', async (legs: Leg[], name: string, save: boolean) => {
    const points = drawnPoints(legs);
    const course = drawnCourse(points, await maps.heights(points), name, `drawn-${randomUUID()}`);
    if (save) store.addCourse(course);
    return course;
  });
  handle('deleteCourse', (id: string) => store.deleteCourse(id));
  handle('workouts', () => store.workouts());
  handle('saveWorkout', (w: Workout) => store.saveWorkout(w));
  handle('deleteWorkout', (id: string) => store.deleteWorkout(id));
  handle('importWorkouts', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import workouts', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Workouts', extensions: WORKOUT_FILES }],
    });
    const added: Workout[] = [];
    const errors: string[] = [];
    for (const file of r.canceled ? [] : r.filePaths) {
      const name = path.basename(file, path.extname(file));
      try {
        added.push(store.saveWorkout(parseWorkoutFile(fs.readFileSync(file), path.extname(file), name, `workout-${randomUUID()}`)));
      } catch (e) { errors.push(`${name}: ${(e as Error).message}`); }
    }
    return { added, errors };
  });
  handle('plan', () => store.plan());
  handle('savePlan', (p: PlanProgress | null) => store.savePlan(p));
  handle('rides', () => store.rides());
  handle('ride', (id: string) => store.ride(id));
  handle('deleteRide', (id: string) => { store.deleteRide(id); garmin.forget(id); });

  handle('beginRide', (h: RideHeader) => {
    riding = true;
    awake ??= powerSaveBlocker.start('prevent-display-sleep');
    store.beginRide(h);
  });
  handle('logRide', (rows: RideSamples, efforts: SegmentEffort[], run?: RunState | null, route?: Stretch[]) => store.logRide(rows, efforts, run, route));
  handle('endRide', (ride: Ride) => {
    rideOver();
    if (closing) setImmediate(() => win?.close());
    const saved = store.endRide(ride);
    if (saved) garmin.finished(ride);
    return saved;
  });
  handle('recovered', () => recovered);
  handle('recoveredSeen', () => { recovered = null; });
  handle('updateStatus', () => updates.status);
  handle('checkForUpdate', () => updates.check());
  handle('setUpdateKey', (key: string) => updates.setKey(key));
  handle('installUpdate', () => { if (!riding) updates.install(); });
  handle('showFit', (id: string) => {
    const p = store.fitPath(id);
    if (p) shell.showItemInFolder(p);
    return !!p;
  });
  handle('remoteStatus', () => remote.status);
  handle('remoteSet', (on: boolean) => remote.set(on));
  handle('remotePair', (on: boolean) => remote.pair(on));
  handle('remoteForget', (id: string) => remote.forget(id));
  ipcMain.on('remoteShow', (_e, s: RemoteState | null) => remote.show(s));
  handle('garminStatus', () => garmin.status);
  handle('garminSignIn', () => garmin.signIn());
  handle('garminSignOut', () => garmin.signOut());
  handle('garminAuto', (on: boolean) => garmin.setAuto(on));
  handle('garminSend', (id: string) => garmin.send(id));
  handle('garminSendWaiting', () => garmin.sendWaiting());
  handle('savePhoto', (jpeg: Uint8Array, courseName: string) => store.savePhoto(jpeg, courseName));
  const open = async (folder: string) => {
    const problem = await shell.openPath(folder);
    if (problem) throw new Error(problem);
  };
  handle('showPhotos', () => open(store.photos()));
  handle('saveClip', (mp4: Uint8Array, courseName: string) => store.saveClip(mp4, courseName));
  handle('showClips', () => open(store.clips()));
  handle('antScan', () => antMode('scan'));
  handle('antConnect', () => antMode('connect'));
  handle('antStop', () => antMode('off'));
  handle('calibrateAnt', (on: boolean) => { stick?.calibrate(on); });
  ipcMain.on('setLoad', (_e, load: TrainerLoad) => {
    if (Number.isFinite('watts' in load ? load.watts : load.grade)) stick?.setLoad(load);
  });
}

app.on('second-instance', () => { win?.restore(); win?.focus(); });

void app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const fitDir = TEST_DIR ? path.join(TEST_DIR, 'fit') : path.join(app.getPath('documents'), 'Cycling Trainer');
  const photoDir = TEST_DIR ? path.join(TEST_DIR, 'photos') : path.join(app.getPath('pictures'), 'Cycling Trainer');
  const clipDir = TEST_DIR ? path.join(TEST_DIR, 'clips') : path.join(app.getPath('videos'), 'Cycling Trainer');
  store = new Store(app.getPath('userData'), path.join(app.getAppPath(), 'courses'), fitDir, photoDir, clipDir);
  recoverRide();
  updates = new Updates(app.getPath('userData'), (s) => { if (win && !win.isDestroyed()) win.webContents.send('update', s); });
  garmin = new Garmin(app.getPath('userData'), store, (s) => { if (win && !win.isDestroyed()) win.webContents.send('garmin', s); });
  const tell = (channel: string, v: unknown) => { if (win && !win.isDestroyed()) win.webContents.send(channel, v); };
  remote = new Remote({
    dataDir: app.getPath('userData'), pageDir: path.join(__dirname, 'remote'), local: !!TEST_DIR,
    tell: (s) => tell('remote-status', s), command: (c) => tell('remote', c),
  });
  void remote.start();
  registerIpc();
  createWindow();
  void updates.check();
  win?.webContents.once('did-finish-load', () => garmin.sendWaiting()); // the rider's own screen comes first
});

app.on('window-all-closed', () => {
  void Promise.allSettled([antMode('off'), garmin.close(), remote.close()]).then(() => app.quit());
});
