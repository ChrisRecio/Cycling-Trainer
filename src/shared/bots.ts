import type { Course } from './course';
import type { PaceGroup } from './pace';
import type { Trail } from './roads';
import { CDA, CRR, stepSpeed, type RiderBody } from './physics';

export interface Bot {
  name: string;
  body: RiderBody;
  /** Power relative to the pace group. */
  strength: number;
  d: number;
  /** 1 along the course, -1 back towards its start. */
  dir: number;
  speed: number;
  power: number;
  cadence: number;
  offset: number;
  color: number;
  phase: number;
  /** Over the finish line of a race, and only riding on. */
  finished?: boolean;
  /** The road this rider is on when you took another one. */
  on?: Trail;
}

export const NAMES = [
  'Maya', 'Jonas', 'Priya', 'Theo', 'Lucia', 'Sam', 'Ingrid', 'Mateo', 'Aiko', 'Ben', 'Zoe', 'Omar',
  'Clara', 'Felix', 'Nadia', 'Hugo', 'Elise', 'Ravi', 'Greta', 'Luc', 'Tara', 'Emil', 'Rosa', 'Kenji',
  'Anika', 'Pavel', 'Marie', 'Owen', 'Leila', 'Nils', 'Camille', 'Diego', 'Freya', 'Arjun', 'Sofia', 'Max',
];
export const COLORS = [0xe4572e, 0x2e86ab, 0x8ac926, 0x7b2d8b, 0x29a36a, 0xd81159, 0x3d5a80, 0xf0f0f0, 0x1b998b, 0xff7f50];
const AHEAD = 700; // metres; riders beyond this are out of sight
const RESPAWN = 1200;

/** Small seeded generator so tests are repeatable. */
export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Simulated riders for company. They ride with the same physics as you, at about your
 * effort, so some pass you and some come back to you. Anyone far out of sight is moved
 * to just beyond view, so the road never empties.
 */
export class BotField {
  /** Everyone simulated on the road, the pace group first. */
  readonly bots: Bot[];
  private readonly others: Bot[] = [];
  private readonly rnd: () => number;
  private time = 0;

  constructor(private readonly course: Course, count: number, playerD: number, private pace: number, seed = Date.now(),
    private readonly group: PaceGroup | null = null) {
    this.rnd = random(seed);
    const { rnd } = this;
    for (let i = 0; i < count; i++) {
      let d = playerD + (i + 0.5) * (900 / count) - 300 + (rnd() - 0.5) * 40;
      // Before the start line, a loop has road from the previous lap; other courses have none.
      if (!course.isLoop && d < 0) d = 5 + rnd() * 295;
      this.others.push({
        name: NAMES[i % NAMES.length],
        body: { riderKg: 55 + rnd() * 32, bikeKg: 8, cda: CDA, crr: CRR },
        strength: 0.82 + rnd() * 0.36,
        d: this.clamp(d), dir: 1, speed: 0, power: 0, cadence: 0,
        offset: 1.1 + rnd() * 1.9,
        color: COLORS[Math.floor(rnd() * COLORS.length)],
        phase: rnd() * 100,
      });
    }
    this.bots = [...(group?.riders ?? []), ...this.others];
  }

  private clamp(d: number): number {
    return this.course.isLoop ? d : Math.min(this.course.lapLength, Math.max(0, d));
  }

  /** `playerWkg` is your recent average effort in W/kg, and `dir` the way you ride. */
  update(dt: number, playerD: number, playerWkg: number, dir = 1): void {
    this.time += dt;
    this.group?.update(dt);
    // Follow the player's effort slowly, within what a club ride would do.
    const target = Math.min(4.2, Math.max(1.4, playerWkg));
    this.pace += (target - this.pace) * Math.min(1, dt / 120);
    for (const b of this.others) {
      const road = b.on ?? this.course;
      const grade = b.dir * road.gradeAt(b.d);
      const effort = grade > 0.02 ? 1.15 : grade < -0.03 ? 0.35 : 1;
      const surge = 1 + 0.12 * Math.sin(this.time / 23 + b.phase) + 0.06 * Math.sin(this.time / 7 + b.phase * 2);
      const gap = (b.d - playerD) * dir;
      // Ease riders back towards you when they drift off.
      const tether = b.dir !== dir ? 1 : Math.min(1.2, Math.max(0.8, 1 - gap / 2500));
      b.power = b.body.riderKg * this.pace * b.strength * effort * surge * tether;
      b.speed = stepSpeed(b.body, {
        speed: b.speed, power: b.power, grade, elevation: road.elevation(b.d),
        maxSpeed: road.safeSpeedAt(b.d, b.dir), draft: 0.85,
      }, dt);
      b.d = this.clamp(b.d + b.dir * b.speed * dt);
      b.cadence = b.power < b.body.riderKg * 0.8 && grade < -0.03 ? 0 : 84 - Math.max(0, grade) * 200 + 5 * Math.sin(b.phase);
      if (Math.abs(gap) > RESPAWN) this.respawn(b, playerD, dir);
    }
  }

  /** You went another way than `old`. Riders already past that junction stay on it, and all of them when you turned back. */
  part(old: Trail, now: Trail, all: boolean): void {
    for (const b of this.others) {
      if (b.on ? now.sharedTo(b.on, b.d) : !all && now.sharedTo(old, b.d)) delete b.on;
      else b.on ??= old;
    }
  }

  private respawn(b: Bot, playerD: number, dir: number): void {
    // Riders met after you turned around come back going your way, some ahead and some behind.
    const ahead = b.dir === dir ? (b.d - playerD) * dir < 0 : this.rnd() < 0.5;
    const d = this.clamp(playerD + dir * (ahead ? 1 : -1) * (AHEAD + this.rnd() * 200));
    // Near a finish or start line there may be no hidden spot on that side.
    if (Math.abs(d - playerD) < AHEAD * 0.8) return;
    delete b.on;
    b.d = d;
    b.dir = dir;
    // Riders placed ahead get reeled in; riders placed behind catch up.
    b.strength = ahead ? 0.8 + this.rnd() * 0.18 : 1.02 + this.rnd() * 0.18;
    b.speed = Math.max(4, b.speed);
  }
}
