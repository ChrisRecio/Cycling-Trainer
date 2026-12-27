import type { Course } from './course';
import { BotField, type Bot } from './bots';
import type { Road } from './fec';
import { RaceField, type RaceSetup } from './race';
import { PaceGroup } from './pace';
import { Trail, type Way } from './roads';
import { airDrag, stepSpeed, type RiderBody } from './physics';
import { emptySamples, rideTotals, ridden, SAMPLE_KEYS, summarize, type Ghost, type Ride, type RideHeader } from './rides';
import type { WorkoutRun, RunEvent } from './workout';
import { findSegments, SegmentTimer, type SegmentEffort } from './segments';

export interface RiderInput { power: number; cadence: number; hr: number; /** The trainer cannot be heard. */ lost?: boolean }

export interface SessionOptions {
  course: Course;
  header: RideHeader;
  body: RiderBody;
  laps: number;
  botCount: number;
  ftp: number;
  /** Get shelter behind simulated riders. */
  drafting?: boolean;
  /** Ride with a group that holds this many W/kg. */
  paceWkg?: number;
  /** Race a field of simulated riders to the finish, instead of having company. */
  race?: RaceSetup | null;
  ghost: Ghost | null;
  workout?: WorkoutRun | null;
  seed?: number;
  /** Carry on this ride, which was cut off `away` real seconds after its last sample. */
  resume?: { ride: Ride; away: number } | null;
}

/** Where a ride of so many laps finishes, or the end of the part of it that was chosen. */
export const finishOf = (course: Course, laps: number, chosen = Infinity): number => (course.endless ? Infinity : Math.min(chosen, course.lapLength * Math.min(laps, course.maxLaps)));

const AUTO_PAUSE_AFTER = 4; // seconds standing still
const END_AFTER = 60; // seconds of rest once the finish is behind you

/** One ride from start to finish. Fed with sensor values; knows nothing about screens or devices. */
export class RideSession {
  readonly course: Course;
  /** The course, when you choose the way at junctions. */
  readonly trail: Trail | null;
  readonly timer: SegmentTimer;
  readonly bots: { readonly bots: Bot[] };
  private readonly company: BotField | null;
  readonly race: RaceField | null;
  readonly pace: PaceGroup | null;
  /** A past ride to race; gone once you turn around, because it did not. */
  ghost: Ghost | null;
  readonly workout: WorkoutRun | null;
  /** What happened in the workout since the screen last looked. */
  workoutEvents: RunEvent[] = [];
  /** End of the road to ride. It moves on when you ride through the finish and there is more road. */
  finish: number;
  /** The moment you reached the finish. After it the ride goes on for as long as you like. */
  crossed: { time: number; ridden: number } | null = null;
  private rest = 0;
  readonly samples = emptySamples();

  readonly start: number;
  /** The finish line. */
  readonly line: number;
  /** Place on the course, counted on through the laps. */
  distance: number;
  /** 1 along the course, -1 back towards its start line. */
  dir = 1;
  /** Metres ridden, whichever way. */
  ridden = 0;
  private turnedAt = -Infinity;
  speed = 0;
  time = 0;
  wall = 0;
  grade = 0;
  drafting = false;
  /** The ride is over: back at the start, or rested after the finish. */
  finished = false;
  /** Paused by the rider. */
  paused = false;
  /** Paused because nobody is pedalling. */
  waiting = true;
  input: RiderInput = { power: 0, cadence: 0, hr: 0 };
  /** Smoothed power over about three seconds, for display. */
  power3s = 0;
  ascent = 0;
  /** Work done at the pedals. */
  kilojoules = 0;
  private effortWkg: number;
  private still = 0;
  private nextSample = 0;
  private sampled = { time: 0, kilojoules: 0 };

  constructor(private readonly opts: SessionOptions) {
    this.course = opts.course;
    this.trail = opts.course instanceof Trail ? opts.course : null;
    this.start = opts.header.startDistance;
    this.distance = opts.resume?.ride.samples.d.at(-1) ?? this.start;
    this.trail?.grow(this.distance);
    this.line = finishOf(opts.course, opts.laps, opts.header.finishDistance);
    this.finish = this.line;
    this.timer = new SegmentTimer(opts.course, findSegments(opts.course));
    this.effortWkg = (opts.ftp * 0.65) / opts.body.riderKg;
    this.race = opts.race ? new RaceField({
      ...opts.race, course: opts.course, start: this.start, finish: this.line, body: opts.body, ftp: opts.ftp, drafting: !!opts.drafting,
    }) : null;
    this.pace = opts.paceWkg && !this.race ? new PaceGroup(opts.course, opts.paceWkg, opts.body, this.distance) : null;
    this.company = this.race ? null : new BotField(opts.course, opts.botCount, this.distance, this.effortWkg, opts.seed, this.pace);
    this.bots = this.race ?? this.company!;
    this.ghost = opts.ghost;
    this.workout = opts.workout ?? null;
    this.grade = opts.course.gradeAt(this.distance);
    if (opts.resume) this.restore(opts.resume.ride, opts.resume.away);
  }

  private restore(ride: Ride, away: number): void {
    const { samples, efforts, ascent } = ride;
    for (const k of SAMPLE_KEYS) this.samples[k].push(...samples[k]);
    const { t, d, wall } = samples;
    // Going over the road again finds the segment the rider was in the middle of.
    for (let i = 1; i < t.length; i++) this.timer.update(d[i - 1], d[i], t[i], t[i] - t[i - 1]);
    this.timer.efforts.splice(0, Infinity, ...efforts);
    this.time = t.at(-1)!;
    this.wall = wall.at(-1)! + Math.max(0, away);
    this.kilojoules = rideTotals(samples).kilojoules;
    this.ascent = ascent;
    this.ridden = ridden(d, this.start).at(-1)!;
    const move = d.findLastIndex((x, i) => i > 0 && x !== d[i - 1]);
    if (move > 0 && d[move] < d[move - 1]) this.head(-1);
    this.race?.update(this.time);
    this.race?.attacks.splice(0);
    if (ride.finish) {
      const at = t.indexOf(ride.finish.seconds);
      this.crossed = { time: ride.finish.seconds, ridden: ridden(d, this.start)[at] };
      if (!this.course.isLoop) this.finish = this.course.lapLength;
      else while (this.distance >= this.finish) this.finish += this.course.lapLength;
    }
    this.nextSample = Math.floor(this.time) + 1;
    this.sampled = { time: this.time, kilojoules: this.kilojoules };
  }

  /** Without the trainer's signal the ride stands still, instead of coasting at zero watts. */
  get running(): boolean { return !this.paused && !this.waiting && !this.finished && !this.input.lost; }

  private get shelter(): number { return this.drafting ? 0.75 : 1; }
  /** The road as the trainer should imitate it, so its resistance and the speed on screen agree. */
  road(gradeShare: number): Road {
    const { body } = this.opts;
    return {
      grade: this.paused ? 0 : this.grade * 100 * gradeShare, crr: body.crr,
      air: airDrag(body, this.course.elevation(this.distance), this.shelter),
    };
  }

  /** Metres to the end of the ride: the finish, or the start line when riding back. */
  get left(): number { return this.dir > 0 ? this.finish - this.distance : this.distance; }

  /** Still on the way to the finish of a race. */
  get racing(): boolean { return !!this.race && !this.crossed; }
  /** Your place in the race, final once you finished. */
  get place(): number | null { return this.race ? this.race.place(this.distance, this.crossed?.time ?? null) : null; }

  /** The junction coming up: how far, the ways on from left to right, and which one you will take. `final` once it is too late to change. */
  get junction(): { distance: number; ways: Way[]; picked: number; final: boolean } | null {
    const next = this.trail?.ahead(this.distance);
    if (!next) return null;
    const distance = next.d - this.distance;
    return { distance, ways: next.ways, picked: next.picked, final: distance < Trail.decideBefore(this.speed) };
  }

  /** Choose a way at the next junction. */
  choose(way: number): boolean {
    const { trail, junction } = this;
    if (!trail || !junction || junction.final || !junction.ways[way] || way === junction.picked) return false;
    const { leg } = trail.ahead(this.distance)!;
    return this.change(trail, () => { trail.take(leg, junction.ways[way], this.distance); return true; });
  }

  /** Change the road ahead, and settle what depends on it. */
  private change(trail: Trail, act: () => boolean, back = false): boolean {
    const old = trail.copy();
    if (!act()) return false;
    this.company?.part(old, trail, back);
    if (this.pace && (back || !this.pace.riders.every((r) => trail.sharedTo(old, r.d)))) this.pace.rejoin(this.distance, this.speed, 1);
    this.timer.renew(findSegments(trail));
    return true;
  }

  /** Ride the other way. False in a race, when there is hardly any road that way, or right after the last turn. */
  turnAround(): boolean {
    const { trail } = this;
    if (this.finished || this.paused || this.racing || this.time - this.turnedAt < 5) return false;
    if (trail) {
      if (!this.change(trail, () => trail.turnBack(this.distance), true)) return false;
      this.turnedAt = this.time;
      return true;
    }
    if ((this.dir > 0 ? this.distance : this.finish - this.distance) < 100) return false;
    this.turnedAt = this.time;
    this.speed = Math.min(this.speed, 3);
    // The furthest point has to be in the file, or the metres to it and back would be lost.
    if (this.time > (this.samples.t.at(-1) ?? 0) + 0.02) this.record();
    this.head(-this.dir);
    return true;
  }

  private head(dir: number): void {
    this.dir = dir;
    this.ghost = null;
    this.grade = dir * this.course.gradeAt(this.distance);
    this.pace?.rejoin(this.distance, this.speed, dir);
  }

  /** Averages over ride time, so pauses do not count. */
  get avgSpeed(): number { return this.time ? this.ridden / this.time : 0; }
  get avgPower(): number { return this.time ? (this.kilojoules * 1000) / this.time : 0; }

  /** Advance by `dt` real seconds. Returns a segment effort if one was just completed. */
  tick(dt: number, input: RiderInput): SegmentEffort | null {
    this.input = input;
    if (this.finished) return null;
    this.wall += dt;
    if (this.waiting && input.power > 0) this.waiting = false;
    if (this.workout) this.workoutEvents.push(...this.workout.tick(dt, input, this.running));
    this.rest = this.crossed && !this.running && !this.paused ? this.rest + dt : 0;
    if (this.rest >= END_AFTER) this.finished = true;
    if (!this.running) return null;

    const { course } = this;
    const before = this.distance;
    const elevation = course.elevation(before);
    this.power3s += (input.power - this.power3s) * Math.min(1, dt / 1.5);
    this.effortWkg += (input.power / this.opts.body.riderKg - this.effortWkg) * Math.min(1, dt / 180);
    this.drafting = !!this.opts.drafting && this.bots.bots.some((b) => !b.on && b.dir === this.dir && (b.d - before) * b.dir > 0.8 && (b.d - before) * b.dir < 5 && b.speed > 4);
    this.speed = stepSpeed(this.opts.body, {
      speed: this.speed, power: input.power, grade: this.dir * course.gradeAt(before), elevation,
      maxSpeed: course.safeSpeedAt(before, this.dir), draft: this.shelter,
    }, dt);
    this.time += dt;
    this.kilojoules += (input.power * dt) / 1000;
    this.distance = Math.min(this.finish, Math.max(0, before + this.dir * this.speed * dt));
    this.ridden += Math.abs(this.distance - before);
    this.grade = this.dir * course.gradeAt(this.distance);
    this.ascent += Math.max(0, course.elevation(this.distance) - elevation);
    this.race?.update(dt);
    this.company?.update(dt, this.distance, this.effortWkg, this.dir);
    const effort = this.timer.update(before, this.distance, this.time, dt);
    if (this.trail?.grow(this.distance)) this.timer.renew(findSegments(this.trail));

    this.still = this.speed < 0.3 && input.power === 0 ? this.still + dt : 0;
    if (this.still > AUTO_PAUSE_AFTER) { this.waiting = true; this.still = 0; this.speed = 0; }
    const end = this.left <= 0;
    if (end && this.dir > 0) this.crossed ??= { time: this.time, ridden: this.ridden };
    else if (end && !this.crossed) this.finished = true; // back at the start
    if (this.time >= this.nextSample || end) this.record();
    if (end && !this.finished) this.goOn();
    return effort;
  }

  /** Past the finish: another lap of a loop, the rest of the road, or back the way you came where it ends. */
  private goOn(): void {
    if (this.dir > 0 && this.course.isLoop) { this.finish += this.course.lapLength; return; }
    if (this.dir > 0 && this.finish < this.course.lapLength) { this.finish = this.course.lapLength; return; }
    this.turnedAt = this.time;
    this.speed = Math.min(this.speed, 3);
    this.head(-this.dir);
  }

  private record(): void {
    const s = this.samples;
    s.t.push(round(this.time, 2));
    s.wall.push(round(this.wall, 2));
    s.d.push(round(this.distance, 2));
    // The average since the last sample, so nothing between two samples is lost.
    const seconds = this.time - this.sampled.time;
    s.power.push(Math.round(seconds > 0 ? ((this.kilojoules - this.sampled.kilojoules) * 1000) / seconds : this.input.power));
    this.sampled = { time: this.time, kilojoules: this.kilojoules };
    s.hr.push(Math.round(this.input.hr));
    s.cadence.push(Math.round(this.input.cadence));
    s.speed.push(round(this.speed, 2));
    this.nextSample = Math.floor(this.time) + 1;
  }

  toRide(): Ride {
    const ride = summarize({ ...this.opts.header, ...(this.workout && { workout: this.workout.record() }), ...(this.opts.race && { race: this.opts.race }), ...(this.trail && { route: this.trail.route(this.distance) }) }, this.samples, this.timer.efforts, (d) => this.course.elevation(d), this.line);
    if (ride.race && ride.finish) ride.race = { ...ride.race, results: this.race!.results({ seconds: ride.finish.seconds, wkg: round(ride.finish.avgPower / this.opts.body.riderKg, 2) }) };
    return ride;
  }
}

function round(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}
