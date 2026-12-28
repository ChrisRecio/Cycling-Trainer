import type { Course } from '../../shared/course';
import type { RideSession } from '../../shared/session';
import { dot, drawMap, drawProfile, drawRoads, drawTicks } from '../ui/charts';
import { h } from '../ui/dom';

const AHEAD = 4000; // metres of road in the profile
const BEHIND = 250;
const YOU = '#ffc22e';
const PAST_RIDE = '#8fe9ff';

/** The hills to come, the whole course and the map, each with a dot where you are. */
export class RoadAhead {
  readonly map = h('canvas', { class: 'mini-map' });
  readonly ahead = h('canvas', { class: 'ahead-profile' });
  readonly lap = h('canvas', { class: 'lap-profile' });

  constructor(private readonly session: RideSession, private readonly course: Course) {}

  draw(): void {
    const { course, session } = this;
    const { distance, trail } = session;
    const at = this.drawAhead(distance);
    dot(this.ahead.getContext('2d')!, at(distance), 5, YOU);
    if (!trail) {
      this.drawLap(distance);
      this.drawCourseMap(distance);
      return;
    }
    drawTicks(this.ahead, at, trail.junctions(distance, distance + AHEAD - BEHIND));
    const project = drawRoads(this.map, trail, distance);
    dot(this.map.getContext('2d')!, project(course.centre(distance)), 5, YOU);
  }

  private drawAhead(distance: number): ReturnType<typeof drawProfile> {
    const { course, session: { dir, finish, timer } } = this;
    if (dir > 0) {
      const from = Math.max(0, Math.min(distance - BEHIND, finish - AHEAD));
      return drawProfile(this.ahead, course, from, Math.min(finish, from + AHEAD), { segments: timer.segments, minSpan: 90 });
    }
    // The road as it comes on the way back, on a scale where your place stays `distance`.
    const from = Math.max(distance - BEHIND, 2 * distance - finish);
    const back = { lapLength: course.lapLength, elevation: (d: number) => course.elevation(2 * distance - d) };
    return drawProfile(this.ahead, back, from, Math.min(2 * distance, from + AHEAD), { minSpan: 90 });
  }

  /** The whole lap, or the chosen part of the course for as long as you are on it. */
  private drawLap(distance: number): void {
    const { course, session: { crossed, finish, line, start, timer } } = this;
    const { lapLength } = course;
    const lap = Math.floor(Math.min(distance, finish - 0.01) / lapLength);
    const part = line - start < lapLength - 1 && !crossed && distance >= start;
    const [from, to] = part ? [start, line] : [lap * lapLength, (lap + 1) * lapLength];
    const at = drawProfile(this.lap, course, from, to, { segments: timer.segments });
    dot(this.lap.getContext('2d')!, at(distance), 5, YOU);
  }

  private drawCourseMap(distance: number): void {
    const { course, map, session: { ghost, time } } = this;
    const project = drawMap(map, course, 'rgba(255,255,255,.85)');
    const g = map.getContext('2d')!;
    const mark = (d: number, r: number, color: string) => { const p = course.centre(d); dot(g, project(p.x, p.y), r, color); };
    if (ghost) mark(ghost.distanceAt(time), 4, PAST_RIDE);
    mark(distance, 5, YOU);
  }
}
