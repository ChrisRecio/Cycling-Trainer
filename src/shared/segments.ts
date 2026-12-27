import type { Course } from './course';

export interface Segment {
  id: string;
  kind: 'climb' | 'sprint';
  name: string;
  /** Lap distances in metres. */
  start: number;
  end: number;
  gain: number;
  avgGrade: number;
}

const MIN_GAIN = 30;
const MIN_LENGTH = 400;
const MIN_AVG = 0.03;
const SPRINT_LENGTH = 300;
const SPRINT_EVERY = 10000;

/** Climbs and sprints on one lap, in riding order. The same course always gives the same list. */
export function findSegments(course: Course): Segment[] {
  const own = course.ownSegments();
  if (own) return own;
  const climbs = findClimbs(course);
  return [...climbs, ...findSprints(course, climbs)].sort((a, b) => a.start - b.start);
}

function findClimbs(course: Course): Segment[] {
  const { z, n, step } = course;
  const out: Segment[] = [];
  const at = (m: number) => Math.round(m / step);
  let i = 0;
  while (i < n - 1) {
    const ahead = Math.min(n - 1, i + at(200));
    if (course.grade[i] < 0.02 || z[ahead] - z[i] < 0.025 * (ahead - i) * step) { i++; continue; }
    // Follow the climb until it loses 10 m or flattens for 500 m.
    let top = i;
    for (let j = i; j < n; j++) {
      if (z[j] > z[top] + 0.5) top = j;
      if (z[top] - z[j] > 10 || (j - top) * step > 500) break;
    }
    // Trim a flat approach to the summit.
    while (top > i + 1 && (z[top] - z[top - 1]) / step < 0.012) top--;
    const gain = z[top] - z[i];
    const length = (top - i) * step;
    if (gain >= MIN_GAIN && length >= MIN_LENGTH && gain / length >= MIN_AVG) {
      out.push(make(course, 'climb', i * step, top * step, gain));
      i = top;
    }
    i++;
  }
  return out;
}

function findSprints(course: Course, climbs: Segment[]): Segment[] {
  const { step, n } = course;
  const len = Math.round(SPRINT_LENGTH / step);
  const out: Segment[] = [];
  for (let zone = 2000; zone + SPRINT_LENGTH < course.lapLength - 500; zone += SPRINT_EVERY) {
    let best = -1;
    let bestCost = Infinity;
    const zoneEnd = Math.min(n - len - 1, Math.round((zone + SPRINT_EVERY - 2000) / step));
    for (let i = Math.round(zone / step); i < zoneEnd; i++) {
      const a = i * step;
      const b = (i + len) * step;
      if (climbs.some((c) => a < c.end + 200 && b > c.start - 200)) continue;
      let cost = 0;
      for (let j = i; j <= i + len; j++) {
        cost += Math.abs(course.grade[j]);
        if (course.safeSpeed[j] < 16) cost = Infinity; // a corner in the way
      }
      if (cost < bestCost) { bestCost = cost; best = i; }
    }
    if (best >= 0 && bestCost / (len + 1) < 0.012) {
      const a = best * step;
      out.push(make(course, 'sprint', a, a + len * step, course.elevation(a + len * step) - course.elevation(a)));
    }
  }
  return out;
}

function make(course: Course, kind: Segment['kind'], start: number, end: number, gain: number): Segment {
  const road = course.roadName((start + end) / 2);
  const label = kind === 'climb' ? 'climb' : 'sprint';
  return {
    id: `${kind}-${Math.round(start)}`, kind, start, end, gain, avgGrade: gain / (end - start),
    name: road ? `${road} ${label}` : `${label[0].toUpperCase()}${label.slice(1)} at ${(start / 1000).toFixed(1)} km`,
  };
}

export interface SegmentEffort {
  segmentId: string;
  lap: number;
  seconds: number;
  /** Ride time at the start of the segment. Missing in rides saved before version 0.3. */
  at?: number;
}

/** Times the rider through segments. A segment joined partway is not timed. */
export class SegmentTimer {
  active: { segment: Segment; lap: number; startedAt: number } | null = null;
  readonly efforts: SegmentEffort[] = [];

  constructor(private readonly course: Course, public segments: Segment[]) {}

  /** The road ahead changed, and with it the climbs and sprints on it. */
  renew(segments: Segment[]): void {
    this.segments = segments;
    const { active } = this;
    if (active && !segments.some((s) => s.id === active.segment.id && Math.abs(s.start - active.segment.start) < 1)) this.active = null;
  }

  /** Call after each move from `d0` to `d1`; `t` is ride time at `d1`. */
  update(d0: number, d1: number, t: number, dt: number): SegmentEffort | null {
    if (d1 < d0) this.active = null; // turned around
    if (d1 <= d0) return null;
    const L = this.course.lapLength;
    const crossing = (at: number) => t - dt * ((d1 - at) / (d1 - d0));
    let done: SegmentEffort | null = null;
    if (this.active) {
      const end = this.active.lap * L + this.active.segment.end;
      if (d1 >= end) {
        done = {
          segmentId: this.active.segment.id, lap: this.active.lap,
          seconds: crossing(end) - this.active.startedAt, at: this.active.startedAt,
        };
        this.efforts.push(done);
        this.active = null;
      }
    }
    if (!this.active) {
      const lap = Math.floor(d1 / L);
      for (const segment of this.segments) {
        const start = lap * L + segment.start;
        if (d0 <= start && d1 > start) this.active = { segment, lap, startedAt: crossing(start) };
      }
    }
    return done;
  }

  /** The next segment ahead and the distance to it, within the ride's remaining distance. */
  next(d: number, finish: number): { segment: Segment; distance: number } | null {
    const L = this.course.lapLength;
    let best: { segment: Segment; distance: number } | null = null;
    for (const segment of this.segments) {
      let at = Math.floor(d / L) * L + segment.start;
      if (at < d) {
        if (this.course.endless) continue;
        at += L;
      }
      if (at + segment.end - segment.start > finish) continue;
      if (!best || at - d < best.distance) best = { segment, distance: at - d };
    }
    return best;
  }
}
