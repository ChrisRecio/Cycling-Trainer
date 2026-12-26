import type { Course } from '../../shared/course';
import type { Segment } from '../../shared/segments';
import { lengthOf, type Block } from '../../shared/workout';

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
  canvas: HTMLCanvasElement, course: Course, from: number, to: number,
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
export function drawTrace(canvas: HTMLCanvasElement, d: number[], v: number[], color: string): void {
  const { g, w, h } = prepare(canvas);
  const from = d[0];
  const span = Math.max(1, d[d.length - 1] - from);
  const bins = Math.max(1, Math.floor(w / 3));
  const sum = new Float64Array(bins);
  const count = new Uint32Array(bins);
  v.forEach((x, i) => {
    const b = Math.min(bins - 1, Math.floor(((d[i] - from) / span) * bins));
    sum[b] += x;
    count[b]++;
  });
  const points = [...sum].flatMap((s, b) => (count[b] ? [{ x: ((b + 0.5) / bins) * w, v: s / count[b] }] : []));
  const hi = Math.max(1, ...points.map((p) => p.v)) * 1.05;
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
}

/** Course outline, north up. Returns the pixel of a world position. */
export function drawMap(canvas: HTMLCanvasElement, course: Course, line: string, width = 2.5): (x: number, y: number) => { x: number; y: number } {
  const { g, w, h } = prepare(canvas);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < course.n; i++) {
    x0 = Math.min(x0, course.x[i]); x1 = Math.max(x1, course.x[i]);
    y0 = Math.min(y0, course.y[i]); y1 = Math.max(y1, course.y[i]);
  }
  const pad = 12;
  const k = Math.min((w - 2 * pad) / Math.max(1, x1 - x0), (h - 2 * pad) / Math.max(1, y1 - y0));
  const at = (x: number, y: number) => ({ x: w / 2 + (x - (x0 + x1) / 2) * k, y: h / 2 - (y - (y0 + y1) / 2) * k });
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

export function dot(g: CanvasRenderingContext2D, p: { x: number; y: number }, r: number, color: string, ring = '#10201d'): void {
  g.beginPath();
  g.arc(p.x, p.y, r * unit(), 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = ring;
  g.stroke();
}

/** Colour of an effort by its share of FTP, from easy to all-out. */
export function effortColor(share: number): string {
  if (share < 0.6) return '#6f8f86';
  if (share < 0.76) return '#4f8fa8';
  if (share < 0.9) return FLAT;
  if (share < 1.06) return '#d9b13b';
  if (share < 1.2) return '#e2803a';
  return '#cf4631';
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
