import type { Course } from '../../shared/course';
import type { RaceLevel } from '../../shared/race';
import type { Section } from '../../shared/section';
import { finishOf } from '../../shared/session';

/** What the rider has chosen to ride. */
export class Choice {
  courseId = '';
  laps = 1;
  start = 0;
  /** Null for the end of the last lap. */
  finish: number | null = null;
  ghostId = '';
  race: RaceLevel | '' = '';
  pacing = 0;
  rehearse = false;
  /** On connected roads: which of the starts, and which way from there. */
  place = 0;
  way = 0;

  /** Another course, to be ridden whole. */
  select(c: Course): void {
    Object.assign(this, new Choice(), { courseId: c.file.id, laps: c.usualLaps, race: this.race });
  }

  /** The part of the course that is chosen. */
  partOf(c: Course): Section {
    return { start: this.start, finish: finishOf(c, this.laps, this.finish ?? undefined) };
  }

  /** The stretch is less than all the chosen laps. */
  isPart(c: Course, { start, finish }: Section): boolean {
    return start > 0 || finish < c.lapLength * this.laps - 0.5;
  }

  set(c: Course, { start, finish }: Section): void {
    this.start = start;
    this.finish = finish < c.lapLength * this.laps - 0.5 ? finish : null;
  }
}
