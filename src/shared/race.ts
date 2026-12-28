import { COLORS, NAMES, random, type Bot } from './bots';
import type { Course } from './course';
import { airDrag, stepSpeed, type RiderBody } from './physics';
import { rivalOf, type Entry, type Style } from './rivals';

/** How strong the field is, measured against your own FTP per kilogram. */
export const RACE_LEVELS = [
  { id: 'easier', name: 'Weaker field', strength: 0.88 },
  { id: 'even', name: 'Even field', strength: 1 },
  { id: 'harder', name: 'Stronger field', strength: 1.12 },
] as const;
export type RaceLevel = (typeof RACE_LEVELS)[number]['id'];

/** With these the same race can be ridden again, which is how a ride that was cut off goes on. */
export interface RaceSetup {
  level: RaceLevel;
  riders: number;
  seed: number;
  /** Who rides, and in what form. Races from before 0.18.0 have riders without a character. */
  entries?: Entry[];
  /** The race of a season this is. */
  season?: { id: string; stage: number };
}
export interface RaceResult { name: string; seconds: number; wkg: number; you?: boolean }
export interface RaceRecord extends RaceSetup { results?: RaceResult[] }

export interface RaceOptions extends RaceSetup {
  course: Course;
  start: number;
  finish: number;
  /** You: the field gets your kind of bike and position. */
  body: RiderBody;
  ftp: number;
  /** Riders shelter behind each other. Without it everyone rides alone, as in an Ironman. */
  drafting: boolean;
}

const STEP = 0.25; // seconds; fixed, so the same seed always gives the same race
const SHELTER = 0.7;
const WHEEL = { max: 6, seek: 15, gap: 1.6 }; // metres
const TURN = 0.98; // share of a rider's own power that the wheel in front has to be worth
const RESERVE = 250; // joules per kilogram above FTP before a rider has to ease off
const SPRINT = { length: 300, longest: 2.5 * 3600 };
const PLAIN: Pick<Style, 'climbs' | 'sprint' | 'attacks'> = { climbs: 1, sprint: 1.9, attacks: 2 };
const EARLY = { at: 0.85, seconds: 75 }; // share of the race ridden when riders who want to avoid a sprint against you go
const LATEST = 24 * 3600;
const G = 9.80665;

interface Racer {
  bot: Bot;
  style: Pick<Style, 'climbs' | 'sprint' | 'attacks'>;
  /** Where to make a move that was planned before the start. */
  moveAt: number;
  ftp: number;
  /** Power for the whole distance. */
  goal: number;
  /** What is left for efforts above FTP, 0 to 1. */
  reserve: number;
  attackUntil: number;
  d: number;
  before: number;
  joules: number;
  finished: number | null;
}

const hundredths = (v: number) => Math.round(v * 100) / 100;

/** Share of FTP a trained rider can hold for so long: a little over it for 20 minutes, about 78% for five hours. */
export function raceEffort(seconds: number): number {
  const hours = Math.max(0.1, seconds / 3600);
  return Math.min(1.15, hours < 1 ? hours ** -0.045 : hours ** -0.15);
}

/** Riders who start with you and race for the finish by the same physics. They do not wait for you. */
export class RaceField {
  readonly bots: Bot[];
  /** Attacks since the screen last looked. */
  readonly attacks: Bot[] = [];
  private readonly racers: Racer[];
  private readonly rnd: () => number;
  private readonly expected: number;
  private time = 0;
  private owed = 0;

  constructor(readonly o: RaceOptions) {
    this.rnd = random(o.seed);
    const { rnd } = this;
    const { strength } = RACE_LEVELS.find((l) => l.id === o.level)!;
    const wkg = (o.ftp / o.body.riderKg) * strength;
    this.expected = this.timeFor(o.body, o.ftp * strength);
    const effort = raceEffort(this.expected);
    this.racers = Array.from({ length: o.riders }, (_, i) => {
      const entry = o.entries?.[i];
      const rival = entry && rivalOf(entry.name);
      const anyKg = 55 + rnd() * 32;
      const riderKg = rival?.riderKg ?? anyKg;
      // The sum of three dice: most riders are close together, a few are far off. Riders with a name are, by their own nature.
      const luck = rnd() + rnd() + rnd() - 1.5;
      const ftp = riderKg * wkg * (rival ? rival.style.power * rival.talent * (1 + entry.form + luck * 0.05) : 1 + luck * 0.16);
      const d = o.start + (i % 5) + Math.floor(i / 5) * 2;
      return {
        bot: {
          name: entry?.name ?? (i < NAMES.length ? NAMES[i] : `Rider ${i + 1}`),
          body: { ...o.body, riderKg, cda: o.body.cda * (riderKg / o.body.riderKg) ** 0.45 * (rival?.style.air ?? 1) },
          strength: 1, d, dir: 1, speed: 0, power: 0, cadence: 0, offset: 1 + (i % 3) * 0.9 + rnd() * 0.3,
          color: COLORS[Math.floor(rnd() * COLORS.length)], phase: rnd() * 100,
        },
        style: rival?.style ?? PLAIN, moveAt: entry?.early ? o.start + (o.finish - o.start) * (EARLY.at + rnd() * 0.07) : Infinity,
        ftp, goal: ftp * effort, reserve: 1, attackUntil: 0, d, before: d, joules: 0, finished: null,
      };
    });
    this.bots = this.racers.map((r) => r.bot);
  }

  /** Seconds a rider alone would need at the effort that suits the distance. */
  private timeFor(body: RiderBody, ftp: number): number {
    const { course, start, finish } = this.o;
    let t = 3600;
    for (let round = 0; round < 3; round++) {
      const power = ftp * raceEffort(t);
      let d = start;
      let speed = 5;
      for (t = 0; d < finish && t < LATEST; t += 2) {
        speed = stepSpeed(body, { speed, power, grade: course.gradeAt(d), elevation: course.elevation(d), maxSpeed: course.safeSpeedAt(d),
          draft: 1 }, 2);
        d += Math.max(0.5, speed) * 2;
      }
    }
    return t;
  }

  update(dt: number): void {
    this.owed += dt;
    while (this.owed >= STEP) { this.owed -= STEP; this.step(); }
    // Between two steps, so nobody jumps.
    for (const r of this.racers) r.bot.d = r.before + (r.d - r.before) * (this.owed / STEP);
  }

  private step(): void {
    this.time += STEP;
    const order = this.o.drafting ? [...this.racers].sort((a, b) => b.d - a.d) : this.racers;
    order.forEach((r, i) => this.move(r, this.o.drafting && r.finished === null ? order.slice(0, i).findLast((x) => x.finished === null)
      : undefined));
  }

  private move(r: Racer, wheel: Racer | undefined): void {
    const { course, finish } = this.o;
    const { bot } = r;
    r.before = r.d;
    const grade = bot.dir * course.gradeAt(r.d);
    const elevation = course.elevation(r.d);
    const gap = wheel ? wheel.before - r.d : Infinity; // the rider in front has already moved
    const draft = gap < WHEEL.max ? SHELTER : 1;
    let power = this.effort(r, grade);
    let maxSpeed = course.safeSpeedAt(r.d, bot.dir);
    // Stay behind a wheel until it is clearly slower than riding alone would be. Then it is time to take a turn in front.
    if (wheel && gap < WHEEL.seek && this.time > r.attackUntil && finish - r.d > SPRINT.length) {
      const speed = Math.max(0, wheel.bot.speed + (gap - WHEEL.gap) * 0.3);
      const alongside = gap < WHEEL.gap && bot.speed < wheel.bot.speed + 0.1; // not really passing, so fall in behind
      if (alongside || this.needed(bot, wheel.bot.speed, grade, elevation, 1) > power * TURN) {
        const kg = bot.body.riderKg + bot.body.bikeKg;
        const wanted = this.needed(bot, speed, grade, elevation, draft) + kg * (speed - bot.speed) * Math.max(1, bot.speed) * 0.5;
        if (gap < WHEEL.gap) maxSpeed = Math.min(maxSpeed, Math.max(1, speed)); // a touch of the brakes
        power = Math.min(Math.max(0, wanted), r.reserve > 0.3 ? r.goal * 1.25 : power);
      }
    }
    if (r.finished !== null) power = r.goal * 0.5;
    r.reserve = Math.min(1, r.reserve - ((power - r.ftp) * STEP) / (RESERVE * bot.body.riderKg) * (power > r.ftp ? 1 : 0.5));
    bot.power = power;
    bot.speed = stepSpeed(bot.body, { speed: bot.speed, power, grade, elevation, maxSpeed, draft }, STEP);
    bot.cadence = power < r.goal * 0.25 ? 0 : 88 - Math.max(0, grade) * 200 + 5 * Math.sin(bot.phase);
    r.d += bot.dir * bot.speed * STEP;
    if (r.finished === null) {
      r.joules += power * STEP;
      if (r.d >= finish) {
        r.finished = this.time - STEP * ((r.d - finish) / (r.d - r.before));
        bot.finished = true;
      }
    }
    if (!course.isLoop && (r.d >= course.lapLength || r.d <= 0)) {
      r.d = Math.min(course.lapLength, Math.max(0, r.d));
      bot.dir = r.d > 0 ? -1 : 1; // rolls back along the road, as you do
    }
  }

  /** Power a racer puts in when nobody else is near. */
  private effort(r: Racer, grade: number): number {
    const left = this.o.finish - r.d;
    if (this.expected < SPRINT.longest && left < SPRINT.length) return r.ftp * (1 + (r.style.sprint - 1) * Math.max(0, r.reserve));
    if (this.time < r.attackUntil) return r.goal * 1.45;
    if (r.d > r.moveAt) {
      r.moveAt = Infinity;
      r.attackUntil = this.time + EARLY.seconds;
      this.attacks.push(r.bot);
    } else if (left > 800 && this.time > 120 && r.reserve > 0.5 && this.rnd() < (r.style.attacks * STEP) / this.expected) {
      r.attackUntil = this.time + 20 + this.rnd() * 40;
      this.attacks.push(r.bot);
    }
    const hill = grade > 0.02 ? 1 + Math.min(0.15, grade * 2.5) * r.style.climbs : grade < -0.05 ? 0.2 : grade < -0.03 ? 0.6 : 1;
    const wave = 1 + 0.05 * Math.sin(this.time / 41 + r.bot.phase);
    return Math.min(r.goal * hill * wave, r.reserve > 0.05 ? Infinity : r.ftp * 0.92);
  }

  /** Watts to hold a speed. */
  private needed(bot: Bot, speed: number, grade: number, elevation: number, draft: number): number {
    const kg = bot.body.riderKg + bot.body.bikeKg;
    return speed * (kg * G * (grade + bot.body.crr) + 0.5 * airDrag(bot.body, elevation, draft) * speed * speed);
  }

  /** Your place at this moment, or for good once you have a time. */
  place(playerD: number, playerTime: number | null): number {
    if (playerTime === null) return 1 + this.racers.filter((r) => r.finished !== null || r.d > playerD).length;
    // The race moves in steps, so someone just ahead of you may not be over the line here yet.
    const time = (r: Racer) => r.finished ?? this.time + (this.o.finish - r.d) / Math.max(0.1, r.bot.speed);
    return 1 + this.racers.filter((r) => hundredths(time(r)) < hundredths(playerTime)).length;
  }

  /** Everyone's time, fastest first. Riders still on the road finish their race here. */
  results(finish: { seconds: number; avgPower: number }): RaceResult[] {
    const you = { seconds: finish.seconds, wkg: hundredths(finish.avgPower / this.o.body.riderKg) };
    while (this.racers.some((r) => r.finished === null) && this.time < LATEST) this.step();
    return [
      { name: 'You', ...you, you: true },
      ...this.racers.filter((r) => r.finished !== null).map((r) => ({
        name: r.bot.name, seconds: hundredths(r.finished!), wkg: hundredths(r.joules / r.finished! / r.bot.body.riderKg),
      })),
    ].sort((a, b) => a.seconds - b.seconds);
  }
}
