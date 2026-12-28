import type { Course } from '../../shared/course';
import type { RoadEdge, Roads, Trail } from '../../shared/roads';
import type { Segment } from '../../shared/segments';
import { ZONES, zoneOf } from '../../shared/training';
import { lengthOf, onTarget, type Block, type StepResult } from '../../shared/workout';

const FLAT = '#5f9e7c';
export function gradeColor(g: number): string {
  const p = g * 100;
  if (p < -1.5) return '#4f8fa8';
  if (p < 2) return FLAT;
  if (p < 4) return '#d9b13b';
  if (p < 7) return '#e2803a';
  return '#cf4631';
}

/** Grows markers and lines with the text size, which follows the screen while riding. */
const unit = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;

/** A canvas that matches its size on screen; returns a context in CSS pixels. */
export function prepare(canvas: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } {
  const w = canvas.clientWidth || 300;
  const h = canvas.clientHeight || 80;
  const r = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) {
    canvas.width = Math.round(w * r);
    canvas.height = Math.round(h * r);
  }
  const g = canvas.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, w, h);
  return { g, w, h };
}

/** Elevation between two ride distances, coloured by gradient. Returns the pixel of a distance. */
export function drawProfile(
  canvas: HTMLCanvasElement, course: Pick<Course, 'elevation' | 'lapLength'>, from: number, to: number,
  opts: { segments?: Segment[]; minSpan?: number } = {},
): (d: number) => { x: number; y: number } {
  const { g, w, h } = prepare(canvas);
  const N = Math.max(2, Math.floor(w / 2));
  const z = Array.from({ length: N + 1 }, (_, i) => course.elevation(from + ((to - from) * i) / N));
  // A lap's end wraps to its start, so read the last point from just before it.
  z[N] = course.elevation(to - 0.01);
  const lo = Math.min(...z);
  const hi = Math.max(lo + (opts.minSpan ?? 60), ...z);
  const top = opts.segments ? 16 : 6;
  const at = (d: number, elev = course.elevation(Math.min(d, to - 0.01))) => ({
    x: ((d - from) / (to - from)) * w,
    y: h - 4 - ((elev - lo) / (hi - lo)) * (h - top - 4),
  });
  for (let i = 0; i < N; i++) {
    const a = from + ((to - from) * i) / N;
    const b = from + ((to - from) * (i + 1)) / N;
    g.fillStyle = gradeColor((z[i + 1] - z[i]) / (b - a));
    g.beginPath();
    g.moveTo(at(a).x, h);
    g.lineTo(at(a).x, at(a, z[i]).y);
    g.lineTo(at(b).x + 0.6, at(b, z[i + 1]).y);
    g.lineTo(at(b).x + 0.6, h);
    g.fill();
  }
  for (const s of opts.segments ?? []) {
    const L = course.lapLength;
    for (let lap = Math.floor(from / L); lap <= Math.floor(to / L); lap++) {
      const a = Math.max(from, lap * L + s.start);
      const b = Math.min(to, lap * L + s.end);
      if (b <= a) continue;
      g.fillStyle = s.kind === 'climb' ? '#cf4631' : '#ffc22e';
      g.fillRect(at(a).x, 4, Math.max(3, at(b).x - at(a).x), 4);
    }
  }
  return at;
}

/** A sensor trace against ride distance, averaged per few pixels so it reads as a line, not noise. */
/** `target` is a second line over the first, for what was asked. */
export function drawTrace(canvas: HTMLCanvasElement, d: number[], v: number[], color: string, target: number[] = []): void {
  const { g, w, h } = prepare(canvas);
  const from = d[0];
  const span = Math.max(1, d[d.length - 1] - from);
  const bins = Math.max(1, Math.floor(w / 3));
  const binned = (values: number[]) => {
    const sum = new Float64Array(bins);
    const count = new Uint32Array(bins);
    values.forEach((x, i) => {
      const b = Math.min(bins - 1, Math.floor(((d[i] - from) / span) * bins));
      sum[b] += x;
      count[b]++;
    });
    return [...sum].flatMap((s, b) => (count[b] ? [{ x: ((b + 0.5) / bins) * w, v: s / count[b] }] : []));
  };
  const points = binned(v);
  const asked = binned(target);
  const hi = Math.max(1, ...[...points, ...asked].map((p) => p.v)) * 1.05;
  const y = (value: number) => h - (value / hi) * (h - 4);
  g.beginPath();
  points.forEach((p, i) => (i ? g.lineTo(p.x, y(p.v)) : g.moveTo(p.x, y(p.v))));
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.stroke();
  g.lineTo(points[points.length - 1].x, h);
  g.lineTo(points[0].x, h);
  g.globalAlpha = 0.18;
  g.fillStyle = color;
  g.fill();
  g.globalAlpha = 1;
  if (!asked.length) return;
  g.beginPath();
  asked.forEach((p, i) => (i ? g.lineTo(p.x, y(p.v)) : g.moveTo(p.x, y(p.v))));
  g.strokeStyle = '#fff';
  g.lineWidth = 1.5;
  g.stroke();
}

/** The middle of a course, and the scale that fits it on a map. */
function fitMap(course: Course, w: number, h: number): { x0: number; y0: number; k: number } {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < course.n; i++) {
    x0 = Math.min(x0, course.x[i]); x1 = Math.max(x1, course.x[i]);
    y0 = Math.min(y0, course.y[i]); y1 = Math.max(y1, course.y[i]);
  }
  const pad = 12;
  return { x0: (x0 + x1) / 2, y0: (y0 + y1) / 2, k: Math.min((w - 2 * pad) / Math.max(1, x1 - x0), (h - 2 * pad) / Math.max(1, y1 - y0)) };
}

/** Course outline, north up. Returns the pixel of a world position. */
export function drawMap(canvas: HTMLCanvasElement, course: Course, line: string, width = 2.5): (x: number,
  y: number) => { x: number; y: number } {
  const { g, w, h } = prepare(canvas);
  const { x0, y0, k } = fitMap(course, w, h);
  const at = (x: number, y: number) => ({ x: w / 2 + (x - x0) * k, y: h / 2 - (y - y0) * k });
  g.strokeStyle = line;
  g.lineWidth = width * unit();
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < course.n; i += 2) {
    const p = at(course.x[i], course.y[i]);
    if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
  }
  g.stroke();
  return at;
}

/** Dashed lines on a profile from `drawProfile`, where roads meet. */
export function drawTicks(canvas: HTMLCanvasElement, at: ReturnType<typeof drawProfile>, places: number[]): void {
  const g = canvas.getContext('2d')!;
  g.save();
  g.strokeStyle = 'rgba(255,255,255,.75)';
  g.setLineDash([4, 4]);
  g.beginPath();
  for (const d of places) { g.moveTo(at(d).x, 0); g.lineTo(at(d).x, canvas.clientHeight); }
  g.stroke();
  g.restore();
}

/** One road of a network, on a map. */
function traceRoad(g: CanvasRenderingContext2D, roads: Roads, e: RoadEdge,
  at: (p: { x: number; y: number }) => { x: number; y: number }): void {
  for (let i = e.first; i <= e.last; i++) {
    const p = at({ x: roads.x[i], y: roads.y[i] });
    if (i > e.first) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
  }
}

/** The roads around the rider, north up, with the way behind and ahead marked. */
export function drawRoads(canvas: HTMLCanvasElement, trail: Trail, distance: number,
  reach = 2500): (p: { x: number; y: number }) => { x: number; y: number } {
  const { g, w, h } = prepare(canvas);
  const me = trail.centre(distance);
  const k = Math.min(w, h) / (2 * reach);
  const at = (p: { x: number; y: number }) => ({ x: w / 2 + (p.x - me.x) * k, y: h / 2 - (p.y - me.y) * k });
  g.lineJoin = 'round';
  g.strokeStyle = 'rgba(255,255,255,.7)';
  g.lineWidth = 2 * unit();
  g.beginPath();
  for (const e of trail.roads.edges) traceRoad(g, trail.roads, e, at);
  g.stroke();
  g.strokeStyle = '#ffc22e';
  g.lineWidth = 3 * unit();
  g.beginPath();
  for (let d = distance; d < distance + 2 * reach; d += 30) {
    const p = at(trail.centre(d));
    if (d > distance) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
  }
  g.stroke();
  return at;
}

/** Every road of a network, for choosing where to start. Returns the pixel of a world position. */
export function drawNetwork(canvas: HTMLCanvasElement, roads: Roads, line: string): (x: number, y: number) => { x: number; y: number } {
  const { g, w, h } = prepare(canvas);
  const { x0, y0, k } = fitMap(roads, w, h);
  const at = (x: number, y: number) => ({ x: w / 2 + (x - x0) * k, y: h / 2 - (y - y0) * k });
  g.strokeStyle = line;
  g.lineWidth = 2.5 * unit();
  g.lineJoin = 'round';
  g.beginPath();
  for (const e of roads.edges) traceRoad(g, roads, e, (p) => at(p.x, p.y));
  g.stroke();
  roads.file.network!.junctions.forEach((_, j) => { const p = roads.junction(j); dot(g, at(p.x, p.y), 2.2, line); });
  return at;
}

/** Marks a stretch of the course on a map from `drawMap`. */
export function drawStretch(canvas: HTMLCanvasElement, course: Course, project: ReturnType<typeof drawMap>, from: number, to: number,
  line: string, width: number): void {
  const g = canvas.getContext('2d')!;
  g.strokeStyle = line;
  g.lineWidth = width * unit();
  g.beginPath();
  const steps = Math.max(1, Math.ceil((to - from) / (course.step * 2)));
  for (let i = 0; i <= steps; i++) {
    // Just short of the end, because a lap's end wraps to its start.
    const c = course.centre(from + ((to - 0.01 - from) * i) / steps);
    const p = project(c.x, c.y);
    if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y);
  }
  g.stroke();
}

export function dot(g: CanvasRenderingContext2D, p: { x: number; y: number }, r: number, color: string, ring = '#10201d'): void {
  g.beginPath();
  g.arc(p.x, p.y, r * unit(), 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = ring;
  g.stroke();
}

const ZONE_COLORS = ['#6f8f86', '#4f8fa8', FLAT, '#d9b13b', '#e2803a', '#cf4631'];
/** Colour of an effort by its share of FTP, from easy to all-out. */
export const effortColor = (share: number): string => ZONE_COLORS[zoneOf(share, 1)];
export const zoneName = (share: number): string => ZONES[zoneOf(share, 1)].name;

/** Power over the last `span` seconds of riding, coloured by zone, with a dashed line at FTP. */
export function drawEffort(canvas: HTMLCanvasElement, t: number[], power: number[], ftp: number, now: number, span: number): void {
  const { g, w, h } = prepare(canvas);
  let first = t.length;
  while (first > 0 && t[first - 1] > now - span) first--;
  const step = w / span;
  let top = ftp * 1.3;
  for (let i = first; i < t.length; i++) top = Math.max(top, power[i]);
  for (let i = first; i < t.length; i++) {
    // Averaged over five seconds, so the shape of the effort shows instead of each pedal stroke.
    let sum = 0;
    let n = 0;
    for (let j = i; j >= 0 && t[j] > t[i] - 5; j--) { sum += power[j]; n++; }
    const watts = sum / n;
    const tall = (watts / top) * (h - 2);
    g.fillStyle = effortColor(watts / ftp);
    g.fillRect(w - (now - t[i] + 1) * step, h - tall, step + 0.6, tall);
  }
  g.strokeStyle = 'rgba(237,243,234,.6)';
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(0, h - (ftp / top) * (h - 2));
  g.lineTo(w, h - (ftp / top) * (h - 2));
  g.stroke();
  g.setLineDash([]);
}

/** Heart rate over the last `span` seconds, on a scale that fits it. Gaps stay empty. False when there was none. */
export function drawHeart(canvas: HTMLCanvasElement, t: number[], hr: number[], now: number, span: number): boolean {
  let first = t.length;
  while (first > 0 && t[first - 1] > now - span) first--;
  const beats = hr.slice(first).filter((v) => v > 0);
  if (!beats.length) return false;
  const { g, w, h } = prepare(canvas);
  const [low, high] = [Math.min(...beats), Math.max(...beats)];
  const room = Math.max(0, 30 - (high - low)) / 2; // a steady heart is a steady line, not a jagged one
  const y = (v: number) => h - 3 - ((v - low + room) / (high - low + 2 * room)) * (h - 6);
  g.strokeStyle = '#ff8f77';
  g.lineWidth = 2;
  g.lineJoin = 'round';
  g.beginPath();
  let last = -Infinity;
  for (let i = first; i < t.length; i++) {
    if (!(hr[i] > 0)) continue;
    const x = w - ((now - t[i]) / span) * w;
    if (t[i] - last > 5) g.moveTo(x, y(hr[i])); else g.lineTo(x, y(hr[i]));
    last = t[i];
  }
  g.stroke();
  return true;
}

/** A workout as blocks of power over time, with a dashed line at FTP. `at` marks the rider's place in it. */
export function drawWorkout(canvas: HTMLCanvasElement, blocks: Block[], ftp: number, at?: number): void {
  const { g, w, h } = prepare(canvas);
  const total = Math.max(1, lengthOf(blocks));
  const top = Math.max(ftp * 1.25, ...blocks.map((b) => Math.max(b.from ?? 0, b.to ?? 0) * 1.05));
  const x = (t: number) => (t / total) * w;
  const y = (watts: number) => h - (watts / top) * (h - 4);
  for (const b of blocks) {
    const [a, z] = [x(b.start), Math.max(x(b.start) + 1, x(b.end) - 1)];
    // Free efforts have no set power, so they are drawn as a pale block at FTP height.
    const [from, to] = [b.from ?? ftp, b.to ?? ftp];
    g.globalAlpha = b.from === null ? 0.3 : 1;
    g.fillStyle = b.from === null ? '#edf3ea' : effortColor((from + to) / 2 / ftp);
    g.beginPath();
    g.moveTo(a, h);
    g.lineTo(a, y(from));
    g.lineTo(z, y(to));
    g.lineTo(z, h);
    g.fill();
  }
  g.globalAlpha = 1;
  g.strokeStyle = 'rgba(237,243,234,.6)';
  g.lineWidth = 1;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(0, y(ftp));
  g.lineTo(w, y(ftp));
  g.stroke();
  g.setLineDash([]);
  if (at !== undefined) {
    g.fillStyle = '#ffc22e';
    g.fillRect(Math.min(w - 2, x(at) - 1), 0, 3, h);
  }
}

export const STEP_COLORS = { good: '#7fd1a0', low: '#ff9c80', high: '#8fe9ff', free: '#6f8f86' };

/** Power ridden in each step as a bar, with a line at what the step asked for. */
export function drawSteps(canvas: HTMLCanvasElement, steps: StepResult[]): void {
  const { g, w, h } = prepare(canvas);
  const total = Math.max(1, steps.reduce((sum, s) => sum + s.seconds, 0));
  const top = Math.max(1, ...steps.map((s) => Math.max(s.average, s.asked ?? 0))) * 1.08;
  const y = (watts: number) => h - (watts / top) * h;
  let at = 0;
  for (const s of steps) {
    const x = (at / total) * w;
    at += s.seconds;
    const width = Math.max(1, (at / total) * w - x - 1);
    g.fillStyle = STEP_COLORS[s.asked === null ? 'free' : onTarget(s.average, s.asked)];
    g.globalAlpha = 0.75;
    g.fillRect(x, y(s.average), width, h);
    g.globalAlpha = 1;
    if (s.asked === null) continue;
    g.fillStyle = '#edf3ea';
    g.fillRect(x, y(s.asked) - 1, width, 2);
  }
}
