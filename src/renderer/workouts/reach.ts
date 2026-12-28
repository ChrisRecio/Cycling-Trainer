import type { Course } from '../../shared/course';
import { stepSpeed, type RiderBody } from '../../shared/physics';
import { lengthOf, previewBlocks, type Workout } from '../../shared/workout';

/** Works out how far a workout takes a rider on a course, and remembers it. */
export class Reach {
  private readonly known = new Map<string, number>();

  /** Whether the course is long enough for the whole workout, ridden from its start. */
  fits(c: Course, w: Workout, rider: RiderBody & { ftp: number }): boolean {
    if (c.endless) return true;
    const finish = c.lapLength * c.maxLaps;
    if (finish > lengthOf(previewBlocks(w, rider.ftp)) * 20) return true; // no one averages 72 km/h
    const { ftp, riderKg, bikeKg, cda, crr } = rider;
    const key = JSON.stringify([c.file.id, w, ftp, riderKg, bikeKg, cda, crr]);
    let d = this.known.get(key);
    if (d === undefined) {
      d = distance(c, w, { ftp, riderKg, bikeKg, cda, crr }, finish);
      this.known.set(key, d);
    }
    return d < finish;
  }
}

function distance(c: Course, w: Workout, { ftp, ...body }: RiderBody & { ftp: number }, finish: number): number {
  const blocks = previewBlocks(w, ftp);
  const total = lengthOf(blocks);
  let [d, speed, i] = [0, 0, 0];
  for (let t = 0; t < total && d < finish; t++) {
    while (blocks[i].end <= t) i++;
    const power = Math.max(blocks[i].from ?? ftp * 1.2, blocks[i].to ?? ftp * 1.2);
    const road = { grade: c.gradeAt(d), elevation: c.elevation(d), maxSpeed: c.safeSpeedAt(d) };
    speed = stepSpeed(body, { speed, power, ...road, draft: 0.75 }, 1);
    d += speed;
  }
  return d;
}
