/** Workouts: what they are made of, and how one is carried out second by second. */

import { Easing } from './powerHold';

export interface Target { unit: 'ftp' | 'watts'; value: number }

export type Step =
  /** Power that moves evenly from one value to another. */
  | { kind: 'warmup' | 'cooldown' | 'change'; seconds: number; from: Target; to: Target }
  | { kind: 'steady'; seconds: number; target: Target }
  | { kind: 'intervals'; repeat: number; on: { seconds: number; target: Target }; off: { seconds: number; target: Target } }
  | { kind: 'free'; seconds: number; label?: string; scored?: boolean }
  /** The ramp test: harder every step until the rider gives in. Only used by the built-in test. */
  | { kind: 'ramp'; start: number; add: number; seconds: number };

export type TestKind = 'ftp20' | 'ramp';

export interface Workout {
  id: string;
  name: string;
  description: string;
  steps: Step[];
  test?: TestKind;
}

/** How one step went. */
export interface StepResult {
  label: string;
  seconds: number;
  /** Average power the step asked for; null when the effort was the rider's own. */
  asked: number | null;
  average: number;
}

/** Within 5% of what a step asked for counts as holding it. */
export function onTarget(average: number, asked: number): 'low' | 'good' | 'high' {
  return average < asked * 0.95 ? 'low' : average > asked * 1.05 ? 'high' : 'good';
}

/** What a ride remembers about its workout. */
export interface WorkoutRecord {
  /** Missing on rides from version 0.3. */
  id?: string;
  name: string;
  test?: TestKind;
  completed: boolean;
  /** Everything but the cool-down was ridden. */
  mainDone?: boolean;
  ftpBefore: number;
  /** Set when a test gave a result. */
  ftpAfter?: number;
  /** Missing on rides from before version 0.11. */
  steps?: StepResult[];
}

/** One stretch of a workout with a single instruction. Power moves evenly from `from` to `to`. */
export interface Block {
  label: string;
  start: number;
  end: number;
  /** Null when the rider chooses the effort. */
  from: number | null;
  to: number | null;
  /** Counts towards an FTP test. */
  scored: boolean;
  ramp: boolean;
}

export const FTP_RANGE = { min: 50, max: 600 };
/** FTP as a share of the average over 20 minutes, and of the best minute of a ramp test. */
const FTP_FROM_20_MIN = 0.95;
const FTP_FROM_RAMP_MINUTE = 0.75;
const RAMP_TOP = 1500;
const MAX_TARGET = 2000;

export const wattsOf = (t: Target, ftp: number): number => Math.round(t.unit === 'ftp' ? (t.value / 100) * ftp : t.value);

/** Lay the steps out in time. `rampTop` limits how far a ramp test is drawn, as it has no set end. */
export function blocksOf(workout: Pick<Workout, 'steps'>, ftp: number, rampTop = RAMP_TOP): Block[] {
  const out: Block[] = [];
  let at = 0;
  const add = (label: string, seconds: number, from: number | null, to = from, extra: Partial<Block> = {}) => {
    out.push({ label, start: at, end: at + seconds, from, to, scored: false, ramp: false, ...extra });
    at += seconds;
  };
  for (const s of workout.steps) {
    switch (s.kind) {
      case 'warmup': add('Warm-up', s.seconds, wattsOf(s.from, ftp), wattsOf(s.to, ftp)); break;
      case 'cooldown': add('Cool-down', s.seconds, wattsOf(s.from, ftp), wattsOf(s.to, ftp)); break;
      case 'change': add('Ramp', s.seconds, wattsOf(s.from, ftp), wattsOf(s.to, ftp)); break;
      case 'steady': add('Steady', s.seconds, wattsOf(s.target, ftp)); break;
      case 'free': add(s.label ?? 'Free riding', s.seconds, null, null, { scored: !!s.scored }); break;
      case 'intervals':
        for (let i = 1; i <= s.repeat; i++) {
          add(`Interval ${i} of ${s.repeat}`, s.on.seconds, wattsOf(s.on.target, ftp));
          if (s.off.seconds > 0) add('Recover', s.off.seconds, wattsOf(s.off.target, ftp));
        }
        break;
      case 'ramp':
        for (let w = s.start, i = 1; w <= Math.max(s.start, rampTop); w += s.add, i++) {
          add(`Ramp step ${i}`, s.seconds, w, w, { scored: true, ramp: true });
        }
        break;
    }
  }
  return out;
}

/** The blocks to show before riding. A ramp test is drawn up to where this FTP would be expected to stop. */
export const previewBlocks = (w: Pick<Workout, 'steps'>, ftp: number): Block[] => blocksOf(w, ftp, ftp / FTP_FROM_RAMP_MINUTE);

export const lengthOf = (blocks: Block[]): number => (blocks.length ? blocks[blocks.length - 1].end : 0);

/* ---------- checking what the rider typed or a file holds ---------- */

const number = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(hi, Math.max(lo, n));
};

export const TARGET_RANGE = { ftp: { min: 10, max: 300 }, watts: { min: 10, max: MAX_TARGET } };
export const MAX_STEPS = 300;
export const MAX_REPEAT = 50;
export const STEP_SECONDS = { min: 5, max: 4 * 3600 };

export function cleanTarget(t: Partial<Target> | undefined): Target {
  const unit = t?.unit === 'watts' ? 'watts' : 'ftp';
  const { min, max } = TARGET_RANGE[unit];
  return { unit, value: Math.round(number(t?.value, min, max, unit === 'ftp' ? 60 : 120)) };
}

const cleanSeconds = (v: unknown, lo = STEP_SECONDS.min) => Math.round(number(v, lo, STEP_SECONDS.max, 300));

/** A custom workout with every value in range. Tests are built in, so nothing here can change an FTP. */
export function cleanWorkout(w: Workout): Workout {
  const steps = (Array.isArray(w.steps) ? w.steps : []).slice(0, MAX_STEPS).flatMap((s): Step[] => {
    switch (s?.kind) {
      case 'warmup': case 'cooldown': case 'change':
        return [{ kind: s.kind, seconds: cleanSeconds(s.seconds), from: cleanTarget(s.from), to: cleanTarget(s.to) }];
      case 'steady': return [{ kind: 'steady', seconds: cleanSeconds(s.seconds), target: cleanTarget(s.target) }];
      case 'free': return [{ kind: 'free', seconds: cleanSeconds(s.seconds) }];
      case 'intervals': return [{
        kind: 'intervals', repeat: Math.round(number(s.repeat, 1, MAX_REPEAT, 1)),
        on: { seconds: cleanSeconds(s.on?.seconds), target: cleanTarget(s.on?.target) },
        off: { seconds: cleanSeconds(s.off?.seconds, 0), target: cleanTarget(s.off?.target) },
      }];
      default: return [];
    }
  });
  if (!steps.length) throw new Error('Add at least one step before saving.');
  return {
    id: String(w.id), name: String(w.name ?? '').trim().slice(0, 80) || 'My workout',
    description: String(w.description ?? '').trim().slice(0, 500), steps,
  };
}

/** An imported step as several, when it is longer or has more repeats than one step may, so nothing is cut off. */
export function splitStep(s: Step): Step[] {
  const parts = <T>(n: number, part: (from: number, to: number) => T) => Array.from({ length: n }, (_, i) => part(i / n, (i + 1) / n));
  if (s.kind === 'intervals') {
    const n = Math.ceil(s.repeat / MAX_REPEAT) || 1;
    return parts(n, (a, b) => ({ ...s, repeat: Math.round(s.repeat * b) - Math.round(s.repeat * a) }));
  }
  return parts(Math.ceil(s.seconds / STEP_SECONDS.max) || 1, (a, b): Step => {
    const seconds = Math.round(s.seconds * b) - Math.round(s.seconds * a);
    if (!('from' in s)) return { ...s, seconds };
    const at = (x: number): Target => ({ unit: s.from.unit, value: s.from.value + (s.to.value - s.from.value) * x });
    return s.from.unit === s.to.unit ? { ...s, seconds, from: at(a), to: at(b) } : { ...s, seconds };
  });
}

/* ---------- carrying one out ---------- */

const COAST_SECONDS = 3; // without pedalling before the clock waits
const RAMP_MISS = 0.75; // below this share of the target the step is being lost
const RAMP_MISS_SECONDS = 10;
const RAMP_STOP_SECONDS = 4;

export const SCALE = { min: 0.5, max: 1.5, step: 0.05 };
/** A workout with more than this share skipped does not count as done. */
const SKIP_LIMIT = 0.25;

/** Everything needed to carry on a workout that was cut off. */
export interface RunState {
  workout: Workout;
  ftp: number;
  blocks: Block[];
  time: number;
  index: number;
  scale: number;
  hold: boolean;
  skipped: number;
  done: boolean;
  previous: WorkoutRun['previous'];
  steps: StepResult[];
  step: { time: number; joules: number; asked: number };
}

export interface RunInput { power: number; cadence: number; /** The trainer cannot be heard. */ lost?: boolean }
export type RunEvent = { type: 'block' } | { type: 'ftp'; ftp: number } | { type: 'done' };

/** Follows a workout while riding: which block it is, what the trainer should hold, and the test result. */
export class WorkoutRun {
  blocks: Block[];
  time = 0;
  done = false;
  /** How hard the rest of the workout is, against how it was written. */
  scale = 1;
  /** The trainer holds the target. When off, the road sets the load and the target is only shown. */
  hold = true;
  private skipped = 0;
  /** The FTP a test arrived at. */
  result: number | null = null;
  /** The step before this one, with the power it averaged. */
  previous: { label: string; average: number } | null = null;
  /** Steps already left behind. */
  private readonly steps: StepResult[] = [];
  private step = { time: 0, joules: 0, asked: 0 };
  private index = 0;
  private started = false;
  private idle = 0;
  private miss = 0;
  private easing = new Easing();
  /** Work and time in the 20-minute effort. A break counts as time at zero watts. */
  private joules = 0;
  private clock = 0;
  /** The last minute of a ramp test, and its best average so far. */
  private minute: { dt: number; power: number }[] = [];
  private minuteTime = 0;
  private minuteJoules = 0;
  private bestMinute = 0;

  constructor(readonly workout: Workout, readonly ftp: number) {
    this.blocks = blocksOf(workout, ftp);
  }

  get block(): Block { return this.blocks[this.index]; }
  get next(): Block | null { return this.blocks[this.index + 1] ?? null; }
  get remaining(): number { return Math.max(0, this.block.end - this.time); }
  /** Seconds to the end of the workout, or null when it is over or lasts until the rider gives in. */
  get left(): number | null { return this.done || this.blocks.slice(this.index).some((b) => b.ramp) ? null
    : Math.max(0, this.blocks.at(-1)!.end - this.time); }
  get inRamp(): boolean { return !this.done && this.block.ramp; }
  /** The clock is waiting for the rider to pedal. */
  get holding(): boolean { return !this.done && !this.block.scored && this.idle > COAST_SECONDS; }

  /** Average power since this step began, leaving out time spent waiting; null in its first moments. */
  get average(): number | null { return this.step.time >= 1 ? this.step.joules / this.step.time : null; }
  /** The average the step has asked for so far, which differs from the target when it rises or falls. */
  get askedAverage(): number | null { return this.block.from !== null && this.step.time ? this.step.asked / this.step.time : null; }

  /** Watts asked for at this moment, or null when the rider chooses. */
  get target(): number | null {
    const { from, to, start, end } = this.block;
    if (this.done || from === null || to === null) return null;
    return Math.round(from + ((to - from) * (this.time - start)) / (end - start));
  }

  /**
   * What the trainer should do now: hold watts, hold a steady slope for a free test effort, or
   * follow the road.
   */
  get command(): { watts: number } | { grade: number } | null {
    const { target } = this;
    if (!this.hold) return null;
    if (target !== null) return { watts: this.easing.of(target) };
    // The hills of a course would spoil an all-out effort, so tests are ridden on an even, gentle slope.
    return !this.done && this.workout.test ? { grade: 1 } : null;
  }

  /** Advance by `dt` seconds. `riding` is false while the ride is paused. */
  tick(dt: number, input: RunInput, riding: boolean): RunEvent[] {
    if (this.done || (!this.started && !riding)) return [];
    this.started = true;
    if (input.lost) return []; // a dropped signal says nothing about the rider

    const pedalling = riding && (input.power > 0 || input.cadence > 0);
    this.idle = pedalling ? 0 : this.idle + dt;
    this.easing.tick(dt, pedalling);
    const { block } = this;
    if (block.scored) this.score(dt, riding ? input.power : 0, block.ramp);
    if (!riding || this.holding) return [];

    this.step.time += dt;
    this.step.joules += input.power * dt;
    this.step.asked += (this.target ?? 0) * dt;
    this.time += dt;
    if (block.ramp) {
      this.miss = input.power < block.to! * RAMP_MISS ? this.miss + dt : 0;
      if (this.miss >= RAMP_MISS_SECONDS || this.idle >= RAMP_STOP_SECONDS) return this.endRamp();
    }
    return this.time >= block.end - 1e-6 ? this.advance() : [];
  }

  /** The rider cannot hold the ramp any longer: work out the result and go to the cool-down. */
  endRamp(): RunEvent[] {
    if (!this.inRamp) return [];
    const from = this.index;
    let to = from;
    while (this.blocks[to]?.ramp) to++;
    const cut = (this.blocks[to]?.start ?? lengthOf(this.blocks)) - this.time;
    this.blocks = [
      ...this.blocks.slice(0, from), { ...this.block, end: this.time },
      ...this.blocks.slice(to).map((b) => ({ ...b, start: b.start - cut, end: b.end - cut })),
    ];
    return this.advance();
  }

  /** A test's result depends on its steps, so only other workouts can be changed on the way. */
  get adjustable(): boolean { return !this.done && !this.workout.test; }

  /** Make this step and all after it harder or easier. */
  setScale(scale: number): void {
    if (!this.adjustable) return;
    const to = Math.min(SCALE.max, Math.max(SCALE.min, Math.round(scale * 100) / 100));
    // Always from the written watts, so going up and down again ends where it began.
    const written = blocksOf(this.workout, this.ftp);
    const at = (w: number | null) => (w === null ? null : Math.min(MAX_TARGET, Math.round(w * to)));
    this.blocks = this.blocks.map((b, i) => (i < this.index ? b : { ...b, from: at(written[i].from), to: at(written[i].to) }));
    this.scale = to;
  }

  /** Leave the rest of this step out. */
  skip(): RunEvent[] {
    if (!this.adjustable) return [];
    const cut = this.remaining;
    // Leaving out the cool-down does not make a workout any less done.
    if (this.next || this.workout.steps.at(-1)?.kind !== 'cooldown') this.skipped += cut;
    this.stretch(-cut);
    return this.advance();
  }

  extend(seconds: number): void { if (this.adjustable) this.stretch(seconds); }

  private stretch(by: number): void {
    this.blocks = this.blocks.map((b, i) => (i < this.index ? b
      : { ...b, start: i === this.index ? b.start : b.start + by, end: b.end + by }));
  }

  /** Tests are left out: their result cannot be trusted after a break. */
  save(): RunState | null {
    const { workout, ftp, blocks, time, index, scale, hold, skipped, done, previous, steps, step } = this;
    return workout.test ? null : { workout, ftp, blocks, time, index, scale, hold, skipped, done, previous, steps: [...steps],
      step: { ...step } };
  }

  static restore(s: RunState): WorkoutRun {
    const run = new WorkoutRun(s.workout, s.ftp);
    const { workout: _workout, ftp: _ftp, ...rest } = structuredClone(s);
    return Object.assign(run, rest, { started: true });
  }

  record(): WorkoutRecord {
    const { workout: { id, name, test }, done, ftp, result } = this;
    const mainDone = (done || (!this.next && this.workout.steps.at(-1)?.kind === 'cooldown'))
      && this.skipped <= SKIP_LIMIT * lengthOf(blocksOf(this.workout, ftp));
    return { id, mainDone, name, ...(test && { test }), completed: done && !this.skipped, ftpBefore: ftp,
      ...(result !== null && { ftpAfter: result }), steps: [...this.steps, ...this.stepSoFar()] };
  }

  /** The present step, once it has lasted long enough to say something. */
  private stepSoFar(): StepResult[] {
    const { average, askedAverage: asked } = this;
    if (this.done || average === null || this.step.time < 5) return [];
    return [{ label: this.block.label, seconds: Math.round(this.step.time), asked: asked === null ? null : Math.round(asked),
      average: Math.round(average) }];
  }

  private advance(): RunEvent[] {
    const events: RunEvent[] = [];
    const left = this.block;
    if (this.average !== null) this.previous = { label: left.label, average: this.average };
    this.steps.push(...this.stepSoFar());
    this.step = { time: 0, joules: 0, asked: 0 };
    const { next } = this;
    if (left.scored && !next?.scored) {
      const raw = left.ramp ? this.bestMinute * FTP_FROM_RAMP_MINUTE : (this.joules / this.clock) * FTP_FROM_20_MIN;
      if (raw >= FTP_RANGE.min) {
        this.result = Math.min(FTP_RANGE.max, Math.round(raw));
        events.push({ type: 'ftp', ftp: this.result });
      }
    }
    if (next) { this.index++; events.push({ type: 'block' }); }
    else { this.done = true; events.push({ type: 'done' }); }
    this.idle = 0;
    return events;
  }

  private score(dt: number, power: number, ramp: boolean): void {
    if (!ramp) { this.joules += power * dt; this.clock += dt; return; }
    this.minute.push({ dt, power });
    this.minuteTime += dt;
    this.minuteJoules += power * dt;
    while (this.minuteTime - this.minute[0].dt >= 60 - 1e-6) {
      const old = this.minute.shift()!;
      this.minuteTime -= old.dt;
      this.minuteJoules -= old.power * old.dt;
    }
    if (this.minuteTime >= 60 - 1e-6) this.bestMinute = Math.max(this.bestMinute, this.minuteJoules / this.minuteTime);
  }
}
