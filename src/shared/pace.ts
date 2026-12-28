import type { Bot } from './bots';
import type { Course } from './course';
import { stepSpeed, type RiderBody } from './physics';

/** Pace choices in W/kg. */
export const PACE_RANGE = { min: 1, max: 5, step: 0.1 };

export type PaceState = 'with' | 'ahead' | 'slipping' | 'dropped';

/** Metres behind the leader and right of the centre line, so the group fills a bike lane two abreast. */
const FORMATION = [
  { name: 'Pace leader', back: 0, offset: 1.4 }, { name: 'Pace 2', back: 2.6, offset: 2.4 },
  { name: 'Pace 3', back: 3.2, offset: 1.2 }, { name: 'Pace 4', back: 6, offset: 2.1 }, { name: 'Pace 5', back: 8.4, offset: 1.4 },
];
const JERSEY = 0x18b5c4; // yellow is you
const LENGTH = FORMATION[FORMATION.length - 1].back;
const START_AHEAD = 4;
const SLACK = 6; // this far off either end still counts as riding with them
const DROPPED = 60;

/**
 * A group that holds one power for the whole ride. They have your weight, bike and air drag, so
 * matching their W/kg keeps you together on every hill.
 */
export class PaceGroup {
  readonly riders: Bot[];
  readonly watts: number;
  private d: number;
  private speed = 0;
  private dir = 1;

  constructor(private readonly course: Course, readonly wkg: number, body: RiderBody, playerD: number) {
    this.watts = wkg * body.riderKg;
    this.d = playerD + START_AHEAD;
    this.riders = FORMATION.map((f, i) => ({
      name: f.name, body, strength: 1, d: 0, dir: 1, speed: 0, power: this.watts, cadence: 0, offset: f.offset, color: JERSEY,
        phase: i * 1.7,
    }));
    this.place();
  }

  update(dt: number): void {
    const { course, d } = this;
    this.speed = stepSpeed(this.riders[0].body, {
      speed: this.speed, power: this.watts, grade: this.dir * course.gradeAt(d), elevation: course.elevation(d),
      maxSpeed: course.safeSpeedAt(d, this.dir), draft: 1,
    }, dt);
    this.d += this.dir * this.speed * dt;
    this.place();
  }

  /** Metres from the rider to the back of the group; negative once past it. */
  gap(playerD: number): number { return (this.d - playerD) * this.dir - LENGTH; }

  state(playerD: number): PaceState {
    const gap = this.gap(playerD);
    if (gap > DROPPED) return 'dropped';
    if (gap > SLACK) return 'slipping';
    return gap < -(LENGTH + START_AHEAD + SLACK) ? 'ahead' : 'with';
  }

  /** Bring the group back to a rider who lost it or turned around. */
  rejoin(playerD: number, speed: number, dir: number): void {
    this.dir = dir;
    this.d = playerD + dir * START_AHEAD;
    this.speed = speed;
    this.place();
  }

  private place(): void {
    const { course } = this;
    this.riders.forEach((r, i) => {
      const d = this.d - this.dir * FORMATION[i].back;
      r.dir = this.dir;
      r.d = course.isLoop ? d : Math.min(course.lapLength, Math.max(0, d));
      r.speed = this.speed;
      r.cadence = this.speed > 0.5 ? 86 + 3 * Math.sin(r.phase) : 0;
    });
  }
}
