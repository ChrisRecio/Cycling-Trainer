import fs from 'node:fs';
import path from 'node:path';
import { BIKES } from '../shared/bikes';
import { DEFAULT_SETTINGS, type RideWithEfforts, type Settings } from '../shared/api';
import { Course, type CourseFile } from '../shared/course';
import { encodeFit } from '../shared/fit';
import { cleanProgress, type PlanProgress } from '../shared/plans';
import { PACE_RANGE } from '../shared/pace';
import { effortStats, emptySamples, rideTotals, SAMPLE_KEYS, summarize, type Ride, type RideHeader, type RideSamples } from '../shared/rides';
import type { SegmentEffort } from '../shared/segments';
import { VOLUMES, type Volumes } from '../shared/sounds';
import { isWeather } from '../shared/weather';
import { cleanWorkout, FTP_RANGE, type Workout } from '../shared/workout';

const MIN_RIDE_SECONDS = 30;

/** Files on the rider's PC: settings, imported courses, rides and FIT exports. */
export class Store {
  private readonly rideDir: string;
  private readonly courseDir: string;
  private readonly workoutDir: string;
  private readonly journal: string;

  constructor(private readonly dataDir: string, private readonly bundledCourses: string, private readonly fitDir: string) {
    this.rideDir = path.join(dataDir, 'rides');
    this.courseDir = path.join(dataDir, 'courses');
    this.workoutDir = path.join(dataDir, 'workouts');
    this.journal = path.join(dataDir, 'ride-in-progress.jsonl');
    fs.mkdirSync(this.rideDir, { recursive: true });
    fs.mkdirSync(this.courseDir, { recursive: true });
    fs.mkdirSync(this.workoutDir, { recursive: true });
  }

  settings(): Settings {
    const saved = readJson<Partial<Settings>>(path.join(this.dataDir, 'settings.json')) ?? {};
    return { ...DEFAULT_SETTINGS, ...saved, volumes: { ...DEFAULT_SETTINGS.volumes, ...saved.volumes } };
  }

  saveSettings(s: Settings): Settings {
    const num = (v: number, lo: number, hi: number, fallback: number) =>
      (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
    const D = DEFAULT_SETTINGS;
    const clean: Settings = {
      riderKg: num(s.riderKg, 30, 200, D.riderKg), bikeKg: num(s.bikeKg, 4, 30, D.bikeKg),
      cda: num(s.cda, 0.15, 0.7, D.cda), crr: num(s.crr, 0.002, 0.012, D.crr), drafting: !!s.drafting,
      ftp: Math.round(num(s.ftp, FTP_RANGE.min, FTP_RANGE.max, D.ftp)), units: s.units === 'imperial' ? 'imperial' : 'metric',
      trainerFeel: num(s.trainerFeel, 0, 1, 1), bots: Math.round(num(s.bots, 0, 40, D.bots)),
      paceWkg: s.paceWkg ? num(s.paceWkg, PACE_RANGE.min, PACE_RANGE.max, 0) : 0,
      sound: !!s.sound,
      volumes: Object.fromEntries(VOLUMES.map(({ id }) => [id, num(s.volumes?.[id], 0, 1, D.volumes[id])])) as Volumes,
      graphics: s.graphics === 'light' ? 'light' : 'full', weather: isWeather(s.weather) ? s.weather : D.weather,
      bike: BIKES.some((b) => b.id === s.bike) ? s.bike : D.bike, bikeColor: /^#[0-9a-f]{6}$/i.test(s.bikeColor) ? s.bikeColor : D.bikeColor,
      devices: Array.isArray(s.devices) ? s.devices : [],
    };
    writeAtomic(path.join(this.dataDir, 'settings.json'), JSON.stringify(clean, null, 2));
    return clean;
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
    return fs.readdirSync(this.rideDir).filter((f) => f.endsWith('.json'))
      .map((f) => readJson<Ride>(path.join(this.rideDir, f))).filter((r): r is Ride => !!r)
      .map(({ samples, efforts, ...summary }) => ({
        ...summary, efforts: effortStats({ samples, efforts }), kilojoules: rideTotals(samples).kilojoules,
      }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  ride(id: string): Ride | null {
    return readJson<Ride>(path.join(this.rideDir, `${safeId(id)}.json`));
  }

  deleteRide(id: string): void {
    fs.rmSync(path.join(this.rideDir, `${safeId(id)}.json`), { force: true });
  }

  /* ---------- crash-safe ride log ---------- */

  beginRide(header: RideHeader): void {
    fs.writeFileSync(this.journal, `${JSON.stringify({ header })}\n`);
  }

  logRide(rows: RideSamples, efforts: SegmentEffort[]): void {
    fs.appendFileSync(this.journal, `${JSON.stringify({ rows, efforts })}\n`);
  }

  endRide(ride: Ride): { fitPath: string } | null {
    let result: { fitPath: string } | null = null;
    if (ride.seconds >= MIN_RIDE_SECONDS) {
      writeAtomic(path.join(this.rideDir, `${safeId(ride.id)}.json`), JSON.stringify(ride));
      result = { fitPath: this.writeFit(ride) };
    }
    fs.rmSync(this.journal, { force: true });
    return result;
  }

  /** Save a ride left behind by a crash or power cut. */
  recover(): Ride | null {
    let lines: string[];
    try { lines = fs.readFileSync(this.journal, 'utf8').split('\n').filter(Boolean); } catch { return null; }
    let header: RideHeader | null = null;
    let efforts: SegmentEffort[] = [];
    const samples = emptySamples();
    for (const line of lines) {
      let entry: { header?: RideHeader; rows?: RideSamples; efforts?: SegmentEffort[] };
      try { entry = JSON.parse(line); } catch { continue; } // the last line may be cut short
      if (entry.header) header = entry.header;
      if (entry.rows) for (const k of SAMPLE_KEYS) samples[k].push(...entry.rows[k]);
      if (entry.efforts) efforts = entry.efforts;
    }
    const file = header && this.courses().find((c) => c.id === header!.courseId);
    if (!header || !file || samples.t.length < 2) {
      fs.rmSync(this.journal, { force: true });
      return null;
    }
    const course = new Course(file);
    const ride = summarize(header, samples, efforts, (d) => course.elevation(d), false);
    return this.endRide(ride) ? ride : null;
  }

  /** The ride's FIT file, written again if it was moved or deleted. */
  fitPath(rideId: string): string | null {
    const ride = this.ride(rideId);
    if (!ride) return null;
    const p = this.fitName(ride);
    return fs.existsSync(p) ? p : this.writeFit(ride);
  }

  private fitName(ride: Ride): string {
    const d = new Date(ride.startedAt);
    const two = (n: number) => String(n).padStart(2, '0');
    const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
    const name = ride.courseName.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 60);
    return path.join(this.fitDir, `${when} ${name}.fit`);
  }

  private writeFit(ride: Ride): string {
    const file = this.courses().find((c) => c.id === ride.courseId);
    if (!file) throw new Error('The course for this ride was deleted, so its FIT file cannot be made.');
    const p = this.fitName(ride);
    fs.mkdirSync(this.fitDir, { recursive: true });
    fs.writeFileSync(p, encodeFit(ride, new Course(file)));
    return p;
  }
}

function safeId(id: string): string {
  if (!/^[\w-]{1,100}$/.test(id)) throw new Error('Invalid id');
  return id;
}

function readJson<T>(p: string): T | null {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) as T; } catch { return null; }
}

function writeAtomic(p: string, text: string): void {
  fs.writeFileSync(`${p}.tmp`, text);
  fs.renameSync(`${p}.tmp`, p);
}
