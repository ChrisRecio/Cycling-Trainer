import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RecoveredRide, RideWithEfforts, SavedRide, Settings } from '../shared/api';
import type { CourseFile } from '../shared/course';
import { heartDrift } from '../shared/drift';
import { encodeFit } from '../shared/fit';
import { cleanProgress, type PlanProgress } from '../shared/plans';
import { RaceField } from '../shared/race';
import { asRidden, openCourse, type Stretch } from '../shared/roads';
import { effortStats, emptySamples, rideTotals, SAMPLE_KEYS, summarize, type Ride, type RideHeader,
  type RideSamples } from '../shared/rides';
import type { SegmentEffort } from '../shared/segments';
import { finishOf } from '../shared/session';
import { cleanSettings } from '../shared/settings';
import { rideStats } from '../shared/training';
import { cleanWorkout, WorkoutRun, type RunState, type Workout } from '../shared/workout';
import { fileName, keep, patiently, readJson, safeId, writeAtomic } from './files';
import { RideList } from './rideList';

const MIN_RIDE_SECONDS = 30;

/** A ride for the list, with what its seconds add up to. */
export function rowOf(ride: Ride | null): RideWithEfforts | null {
  if (!ride) return null;
  if (typeof ride.id !== 'string' || Number.isNaN(Date.parse(ride.startedAt))) throw new Error('It has no name or date.');
  const { samples, efforts, ...summary } = ride;
  return {
    ...summary, efforts: effortStats({ samples, efforts }), kilojoules: rideTotals(samples).kilojoules,
    stats: rideStats(samples), drift: heartDrift(ride),
  };
}

/** Files on the rider's PC: settings, imported courses, rides and FIT exports. */
export class Store {
  private readonly rideDir: string;
  private readonly courseDir: string;
  private readonly workoutDir: string;
  private readonly journal: string;
  private readonly settingsFile: string;
  private readonly list: RideList;

  constructor(
    private readonly dataDir: string, private readonly bundledCourses: string, private readonly fitDir: string,
    private readonly photoDir = path.join(dataDir, 'photos'), private readonly clipDir = path.join(dataDir, 'clips'), version = '',
  ) {
    this.rideDir = path.join(dataDir, 'rides');
    this.list = new RideList(path.join(dataDir, 'ride-list.json'), version);
    this.courseDir = path.join(dataDir, 'courses');
    this.workoutDir = path.join(dataDir, 'workouts');
    this.settingsFile = path.join(dataDir, 'settings.json');
    this.journal = path.join(dataDir, 'ride-in-progress.jsonl');
    fs.mkdirSync(this.rideDir, { recursive: true });
    fs.mkdirSync(this.courseDir, { recursive: true });
    fs.mkdirSync(this.workoutDir, { recursive: true });
  }

  settings(): Settings {
    const saved = readJson<unknown>(this.settingsFile);
    if (!saved) this.setAside();
    return cleanSettings(saved);
  }

  saveSettings(s: Settings): Settings {
    const clean = cleanSettings(s);
    writeAtomic(this.settingsFile, JSON.stringify(clean, null, 2));
    return clean;
  }

  /** Settings that cannot be read are kept beside the new ones, so they can still be repaired by hand. */
  private setAside(): void {
    if (!fs.existsSync(this.settingsFile)) return;
    console.error('The settings could not be read, so the app starts with new ones.');
    try { fs.copyFileSync(this.settingsFile, path.join(this.dataDir, 'settings-damaged.json')); } catch (e) { console.error(e); }
  }

  courses(): CourseFile[] {
    const read = (dir: string) => fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
      .map((f) => readJson<CourseFile>(path.join(dir, f))).filter((c): c is CourseFile => !!c);
    return [...read(this.bundledCourses), ...read(this.courseDir)];
  }

  addCourse(c: CourseFile): void {
    writeAtomic(path.join(this.courseDir, `${safeId(c.id)}.json`), JSON.stringify(c));
  }

  deleteCourse(id: string): void {
    fs.rmSync(path.join(this.courseDir, `${safeId(id)}.json`), { force: true });
  }

  workouts(): Workout[] {
    return fs.readdirSync(this.workoutDir).filter((f) => f.endsWith('.json')).flatMap((f) => {
      const w = readJson<Workout>(path.join(this.workoutDir, f));
      try { return w ? [cleanWorkout(w)] : []; } catch { return []; }
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  saveWorkout(w: Workout): Workout {
    const clean = cleanWorkout(w);
    writeAtomic(path.join(this.workoutDir, `${safeId(clean.id)}.json`), JSON.stringify(clean, null, 2));
    return clean;
  }

  deleteWorkout(id: string): void {
    fs.rmSync(path.join(this.workoutDir, `${safeId(id)}.json`), { force: true });
  }

  plan(): PlanProgress | null {
    return cleanProgress(readJson<PlanProgress>(path.join(this.dataDir, 'plan.json')));
  }

  savePlan(p: PlanProgress | null): PlanProgress | null {
    const clean = cleanProgress(p);
    writeAtomic(path.join(this.dataDir, 'plan.json'), JSON.stringify(clean));
    return clean;
  }

  rides(): RideWithEfforts[] {
    const files = fs.readdirSync(this.rideDir).filter((f) => f.endsWith('.json'));
    const rows = files.map((f) => this.rideRow(path.join(this.rideDir, f)));
    this.list.save(files);
    return rows.filter((r) => r !== null)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /** A ride file never changes unless its size or time does, and reading every second of every ride is slow. */
  private readonly rows = new Map<string, { stamp: string; row: RideWithEfforts | null }>();
  private rideRow(p: string): RideWithEfforts | null {
    const { mtimeMs, size } = fs.statSync(p);
    const stamp = `${mtimeMs}/${size}`;
    const known = this.rows.get(p);
    if (known?.stamp === stamp) return known.row;
    const name = path.basename(p);
    let row = this.list.get(name, stamp);
    if (!row) {
      // One damaged file must not take the rest of the list with it.
      try { row = rowOf(readJson<Ride>(p)); } catch (e) { console.error(`Could not read the ride in ${name}:`, e); }
      if (row) this.list.set(name, stamp, row);
    }
    this.rows.set(p, { stamp, row });
    return row;
  }

  ride(id: string): Ride | null {
    return readJson<Ride>(path.join(this.rideDir, `${safeId(id)}.json`));
  }

  deleteRide(id: string): void {
    fs.rmSync(path.join(this.rideDir, `${safeId(id)}.json`), { force: true });
  }

  /* ---------- crash-safe ride log ---------- */

  /** What the log already says, so an entry holds only what is new and the file stays small however long the ride. */
  private written = new Map<string, unknown>();

  beginRide(header: RideHeader): void {
    // A log that is still here belongs to a ride that could not be saved. Keep it for the next recovery.
    if (fs.existsSync(this.journal)) fs.renameSync(this.journal, path.join(this.dataDir, `ride-in-progress-${randomUUID()}.jsonl`));
    fs.writeFileSync(this.journal, `${JSON.stringify({ header })}\n`, { flush: true });
    this.written.clear();
  }

  logRide(rows: RideSamples, efforts: SegmentEffort[], run: RunState | null = null, route?: Stretch[]): void {
    const now = new Map<string, unknown>();
    const isNew = (key: string, value: unknown): boolean => {
      const text = JSON.stringify(value);
      now.set(key, text);
      return this.written.get(key) !== text;
    };
    /** The end of a list that only grows. */
    const more = <T>(key: string, list: T[]): More<T> | undefined => {
      now.set(key, list.length);
      const at = Math.min((this.written.get(key) as number | undefined) ?? 0, list.length);
      return at < list.length ? { at, add: list.slice(at) } : undefined;
    };
    const { steps, ...state } = run ?? { steps: [] };
    const entry: LogEntry = {
      rows, efforts: more('efforts', efforts), steps: more('steps', steps),
      ...(run && { run: Object.fromEntries(Object.entries(state).filter(([k, v]) => isNew(`run.${k}`, v))) }),
      ...(route && isNew('route', route) && { route }),
    };
    // Starts on a new line, in case the write before it was cut short.
    fs.appendFileSync(this.journal, `\n${JSON.stringify(entry)}\n`, { flush: true });
    this.written = now; // not before it is on disk, so what could not be written goes with the next entry
  }

  endRide(ride: Ride): SavedRide | null {
    const saved = this.saveRide(ride);
    fs.rmSync(this.journal, { force: true });
    return saved;
  }

  private saveRide(ride: Ride): SavedRide | null {
    if (ride.seconds < MIN_RIDE_SECONDS) return null;
    writeAtomic(path.join(this.rideDir, `${safeId(ride.id)}.json`), JSON.stringify(ride));
    try {
      return { fitPath: this.writeFit(ride) };
    } catch (e) {
      return { fitPath: null, fitError: (e as Error).message };
    }
  }

  /** Save rides left behind by a crash or power cut. Returns the newest one. */
  recover(): RecoveredRide | null {
    const found: RecoveredRide[] = [];
    for (const f of fs.readdirSync(this.dataDir).filter((n) => /^ride-in-progress.*\.jsonl$/.test(n))) {
      const p = path.join(this.dataDir, f);
      try {
        const cutOff = this.readJournal(p);
        const ride = cutOff?.ride;
        // A ride that was carried on may already be saved with more in it than its new log.
        const known = ride ? this.ride(ride.id)?.samples.t.length ?? 0 : 0;
        // With nothing new it was cut off again before it got going, and can still be carried on.
        if (ride && ride.samples.t.length >= known && (ride.samples.t.length === known || this.saveRide(ride))) found.push(cutOff!);
        patiently(() => fs.rmSync(p, { force: true }));
      } catch (e) {
        console.error(`Could not recover ${f}, so it stays for the next start:`, e);
      }
    }
    return found.sort((a, b) => b.ride.startedAt.localeCompare(a.ride.startedAt))[0] ?? null;
  }

  private readJournal(p: string): RecoveredRide | null {
    let header: RideHeader | null = null;
    let run: RunState | null = null;
    let efforts: SegmentEffort[] = [];
    let steps: RunState['steps'] = [];
    const samples = emptySamples();
    for (const line of patiently(() => fs.readFileSync(p, 'utf8')).split('\n').filter(Boolean)) {
      let entry: LogEntry;
      try { entry = JSON.parse(line); } catch { continue; } // the last line may be cut short
      if (entry.header) header = entry.header;
      if (entry.rows) for (const k of SAMPLE_KEYS) samples[k].push(...entry.rows[k]);
      efforts = grown(efforts, entry.efforts);
      steps = grown(steps, entry.steps ?? entry.run?.steps);
      if (entry.run) run = { ...run, ...entry.run, steps } as RunState;
      if (entry.route && header) header = { ...header, route: entry.route };
    }
    if (!header || samples.t.length < 2) return null;
    const file = this.courses().find((c) => c.id === header!.courseId);
    const course = file && asRidden(openCourse(file), header);
    if (run) header = { ...header, workout: WorkoutRun.restore(run).record() };
    const finish = course && header.laps ? finishOf(course, header.laps, header.finishDistance) : Infinity;
    const ride = summarize(header, samples, efforts, (d) => course?.elevation(d) ?? 0, finish);
    if (course && ride.race && ride.finish) {
      // The same riders again, because nobody may come back to this ride.
      const { riderKg, bikeKg, cda, crr, ftp, ...now } = this.settings();
      const { body, drafting } = ride.scene ?? { body: { riderKg, bikeKg, cda, crr }, drafting: now.drafting };
      const field = new RaceField({ ...ride.race, course, start: ride.startDistance, finish, body, ftp: ride.ftp ?? ftp, drafting });
      ride.race = { ...ride.race, results: field.results(ride.finish) };
    }
    return { ride, run };
  }

  /** The ride's FIT file, written again if it was moved or deleted. */
  fitPath(rideId: string): string | null {
    const ride = this.ride(rideId);
    if (!ride) return null;
    const p = this.fitName(ride);
    return fs.existsSync(p) ? p : this.writeFit(ride);
  }

  private fitName(ride: Ride): string {
    return path.join(this.fitDir, `${fileName(new Date(ride.startedAt), ride.courseName)}.fit`);
  }

  /** Keeps a picture of the ride. Two in the same second get different names. */
  savePhoto(jpeg: Uint8Array, courseName: string, now = new Date()): string {
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('That is not a picture.');
    return keep(this.photos(), fileName(now, courseName), 'jpg', jpeg);
  }

  /** Keeps a clip of a replay. */
  saveClip(mp4: Uint8Array, courseName: string, now = new Date()): string {
    if (String.fromCharCode(...mp4.subarray(4, 8)) !== 'ftyp') throw new Error('That is not a video.');
    return keep(this.clips(), fileName(now, courseName), 'mp4', mp4);
  }

  /** The folder for clips, made when it is first needed. */
  clips(): string {
    fs.mkdirSync(this.clipDir, { recursive: true });
    return this.clipDir;
  }

  /** The folder for photos, made when it is first needed. */
  photos(): string {
    fs.mkdirSync(this.photoDir, { recursive: true });
    return this.photoDir;
  }

  private writeFit(ride: Ride): string {
    const file = this.courses().find((c) => c.id === ride.courseId);
    if (!file) throw new Error('The course for this ride was deleted, so its FIT file cannot be made.');
    const p = this.fitName(ride);
    fs.mkdirSync(this.fitDir, { recursive: true });
    fs.writeFileSync(p, encodeFit(ride, asRidden(openCourse(file), ride)));
    return p;
  }
}

/** What a list gained since the entry before, and where that goes. */
interface More<T> { at: number; add: T[] }
/** One line of the ride log. It leaves out what has not changed since the line before. */
interface LogEntry {
  header?: RideHeader;
  rows?: RideSamples;
  /** Versions before 0.21 wrote these in full each time. */
  efforts?: More<SegmentEffort> | SegmentEffort[];
  steps?: More<RunState['steps'][number]>;
  run?: Partial<RunState>;
  route?: Stretch[];
}

function grown<T>(list: T[], news: More<T> | T[] | undefined): T[] {
  if (!news) return list;
  return Array.isArray(news) ? news : [...list.slice(0, news.at), ...news.add];
}
