import type { Course } from './course';
import { stepSpeed, type RiderBody } from './physics';
import { raceEffort } from './race';
import type { Section } from './section';

type Rider = RiderBody & { ftp: number };

/** An easy effort, as a share of FTP. */
export const EASY = 0.7;

const known = new Map<string, number>();

/** Seconds a stretch takes at an easy effort. */
export function rideTime(rider: Rider, c: Course, { start, finish }: Section): number {
  const { riderKg, bikeKg, cda, crr } = rider;
  const power = rider.ftp * EASY;
  const key = [c.file.id, start, finish, power, riderKg, bikeKg, cda, crr].join('/');
  let t = known.get(key);
  if (t === undefined) {
    let v = 5;
    t = 0;
    for (let d = start; d < finish; t += 1) {
      v = stepSpeed(rider, { speed: v, power, grade: c.gradeAt(d), elevation: c.elevation(d), maxSpeed: c.safeSpeedAt(d), draft: 1 }, 1);
      d += Math.max(0.5, v);
    }
    known.set(key, t);
  }
  return t;
}

export const lapTime = (rider: Rider, c: Course): number => rideTime(rider, c, { start: 0, finish: c.lapLength });

/** A percentage of FTP most riders can hold for about as long as the stretch takes. A long race course leaves something for the run. */
export function usualEffort(rider: Rider, c: Course, part: Section): number {
  return Math.round(100 * raceEffort(rideTime(rider, c, part)) * (c.file.kind === 'race' ? 0.9 : 0.95));
}
