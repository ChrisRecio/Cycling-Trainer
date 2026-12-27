import { ipcMain, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEVICE_KINDS, type Api, type Settings } from '../shared/api';
import { CALLS, type Call } from '../shared/channels';
import { drawnCourse, drawnPoints } from '../shared/drawn';
import { parseGpx } from '../shared/gpx';
import type { PlanProgress } from '../shared/plans';
import type { RemoteState } from '../shared/remote';
import type { Stretch } from '../shared/roads';
import type { SegmentEffort } from '../shared/segments';
import type { RunState, Workout } from '../shared/workout';
import { parseWorkoutFile, WORKOUT_FILES } from '../shared/workoutFiles';
import type { AntLink } from './ant/link';
import {
  bytes, checked, count, flag, list, oneOf, orNothing, orNull, place, rideHeader, samples, text, thing, trainerLoad, wholeRide, type Checks,
} from './checks';
import type { Garmin } from './garmin';
import type { Maps } from './maps';
import type { Remote } from './remote';
import type { RideGuard } from './rideGuard';
import type { Store } from './store';
import type { Updates } from './updates';
import type { AppWindow } from './window';

export interface Desktop {
  window: AppWindow; store: Store; guard: RideGuard; maps: Maps; garmin: Garmin; remote: Remote; updates: Updates; ant: AntLink;
}

/** The checks on what comes with a request, and then what to do. */
type Handler<K extends Call> = [
  checks: Checks<Parameters<Api[K]>>,
  act: (...given: Parameters<Api[K]>) => ReturnType<Api[K]> | Awaited<ReturnType<Api[K]>>,
];
type Handlers = { [K in Call]: Handler<K> };

const own = <T extends Partial<Handlers>>(handlers: T): T => handlers;
const stretch = (v: unknown): Stretch => list((x) => x)(v) as Stretch;

const courses = ({ store, window, maps }: Desktop) => own({
  courses: [[], () => store.courses()],
  importGpx: [[], async () => {
    const [file] = await window.pickFiles('Import a GPX route', 'GPX route', ['gpx']);
    if (!file) return {};
    try {
      const course = parseGpx(fs.readFileSync(file, 'utf8'), path.basename(file, path.extname(file)), `gpx-${randomUUID()}`);
      store.addCourse(course);
      return { course };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }],
  mapTile: [[count, count, count], (zoom, x, y) => maps.tile(zoom, x, y)],
  findPlace: [[text], (words) => maps.find(words)],
  mapRoute: [[place, place], (from, to) => maps.route(from, to)],
  drawCourse: [[list(list(place)), text, flag], async (legs, name, save) => {
    const points = drawnPoints(legs);
    const course = drawnCourse(points, await maps.heights(points), name, `drawn-${randomUUID()}`);
    if (save) store.addCourse(course);
    return course;
  }],
  deleteCourse: [[text], (id) => store.deleteCourse(id)],
});

const workouts = ({ store, window }: Desktop) => own({
  workouts: [[], () => store.workouts()],
  saveWorkout: [[thing<Workout>()], (w) => store.saveWorkout(w)],
  deleteWorkout: [[text], (id) => store.deleteWorkout(id)],
  importWorkouts: [[], async () => {
    const added: Workout[] = [];
    const errors: string[] = [];
    for (const file of await window.pickFiles('Import workouts', 'Workouts', WORKOUT_FILES, true)) {
      const ending = path.extname(file);
      const name = path.basename(file, ending);
      try {
        added.push(store.saveWorkout(parseWorkoutFile(fs.readFileSync(file), ending, name, `workout-${randomUUID()}`)));
      } catch (e) { errors.push(`${name}: ${(e as Error).message}`); }
    }
    return { added, errors };
  }],
  plan: [[], () => store.plan()],
  savePlan: [[orNull(thing<PlanProgress>())], (p) => store.savePlan(p)],
});

const rides = ({ store, guard, garmin, window }: Desktop) => own({
  rides: [[], () => store.rides()],
  ride: [[text], (id) => store.ride(id)],
  deleteRide: [[text], (id) => { store.deleteRide(id); garmin.forget(id); }],
  beginRide: [[rideHeader], (h) => { guard.begin(); store.beginRide(h); }],
  logRide: [
    [samples, list(thing<SegmentEffort>()), orNothing(thing<RunState>()), (v) => orNothing(list(stretch))(v) ?? undefined],
    (rows, efforts, run, route) => store.logRide(rows, efforts, run, route),
  ],
  endRide: [[wholeRide], (ride) => {
    guard.over();
    window.rideEnded();
    const saved = store.endRide(ride);
    if (saved) garmin.finished(ride);
    return saved;
  }],
  recovered: [[], () => guard.recovered],
  recoveredSeen: [[flag], (carryOn) => {
    // A ride that goes on is sent when it ends.
    if (guard.recovered && !carryOn) garmin.finished(guard.recovered.ride);
    guard.recovered = null;
  }],
  showFit: [[text], (id) => {
    const p = store.fitPath(id);
    if (p) shell.showItemInFolder(p);
    return !!p;
  }],
});

async function open(folder: string): Promise<void> {
  const problem = await shell.openPath(folder);
  if (problem) throw new Error(problem);
}

const pictures = ({ store }: Desktop) => own({
  savePhoto: [[bytes, text], (jpeg, courseName) => store.savePhoto(jpeg, courseName)],
  showPhotos: [[], () => open(store.photos())],
  saveClip: [[bytes, text], (mp4, courseName) => store.saveClip(mp4, courseName)],
  showClips: [[], () => open(store.clips())],
});

const services = ({ updates, guard, garmin, remote }: Desktop) => own({
  updateStatus: [[], () => updates.status],
  checkForUpdate: [[], () => updates.check()],
  setUpdateKey: [[text], (key) => updates.setKey(key)],
  installUpdate: [[], () => { if (!guard.riding) updates.install(); }],
  garminStatus: [[], () => garmin.status],
  garminSignIn: [[], () => garmin.signIn()],
  garminSignOut: [[], () => garmin.signOut()],
  garminAuto: [[flag], (on) => garmin.setAuto(on)],
  garminSend: [[text], (id) => garmin.send(id)],
  garminSendWaiting: [[], () => garmin.sendWaiting()],
  remoteStatus: [[], () => remote.status],
  remoteSet: [[flag], (on) => remote.set(on)],
  remotePair: [[flag], (on) => remote.pair(on)],
  remoteForget: [[text], (id) => remote.forget(id)],
});

const devices = ({ store, ant, window }: Desktop) => own({
  settings: [[], () => store.settings()],
  saveSettings: [[thing<Settings>()], (s) => {
    const saved = store.saveSettings(s);
    ant.setBody(saved);
    return saved;
  }],
  antScan: [[], () => ant.mode('scan')],
  antConnect: [[], () => ant.mode('connect')],
  antStop: [[], () => ant.mode('off')],
  calibrateAnt: [[flag], (on) => ant.calibrate(on)],
  bleReconnect: [[oneOf(DEVICE_KINDS), text, text], (kind, id, name) => window.reconnectBle(kind, id, name)],
});

/** Everything the screens can ask for. A call without a handler does not compile. */
export const handlersFor = (d: Desktop): Handlers => ({
  ...courses(d), ...workouts(d), ...rides(d), ...pictures(d), ...services(d), ...devices(d),
});

/** Answers the app's own page, and nobody else. */
export function listen(d: Desktop): void {
  const handlers = handlersFor(d) as Record<Call, [Checks<unknown[]>, (...given: unknown[]) => unknown]>;
  for (const name of CALLS) {
    const [checks, act] = handlers[name];
    ipcMain.handle(name, (e, ...given) => {
      if (!d.window.owns(e)) throw new Error('Not allowed.');
      return act(...checked(checks, given));
    });
  }
  ipcMain.on('setLoad', (e, given) => {
    const load = d.window.owns(e) ? trainerLoad(given) : null;
    if (load) d.ant.setLoad(load);
  });
  ipcMain.on('remoteShow', (e, state) => { if (d.window.owns(e)) d.remote.show(orNull(thing<RemoteState>())(state)); });
}
