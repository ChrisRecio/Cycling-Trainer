import type { Course } from '../../shared/course';
import { smoothstep } from './noise';

const BESIDE = 4; // metres between two lines that are drawn as one road, or partly over each other
const APART = 8; // samples; closer ones are the same stretch of road
const CELL = 30;
const ALONG = 0.94; // cosine of the angle between them; roads that cross keep their own heights

/**
 * The course as it is drawn. Where it takes a road a second time, the way there and the way back can be up to
 * a metre apart in height, because each was measured and smoothed on its own. Here both lie at their middle, so
 * riders neither float nor sink. The ride itself keeps the course's own heights and slopes.
 */
export function levelled(course: Course): Course {
  if (course.endless) return course; // connected roads hold every road once
  const { n, x, y, z } = course;
  const cells = new Map<string, number[]>();
  const cell = (v: number) => Math.floor(v / CELL);
  for (let i = 0; i < n - 1; i++) {
    const k = `${cell(x[i])},${cell(y[i])}`;
    const list = cells.get(k);
    if (list) list.push(i); else cells.set(k, [i]);
  }
  const even = Float64Array.from(z);
  for (let i = 0; i < n; i++) {
    const at = Math.min(i, n - 2);
    const [hx, hy] = [x[at + 1] - x[at], y[at + 1] - y[at]];
    let sum = z[i];
    let weight = 1;
    for (let a = cell(x[i]) - 1; a <= cell(x[i]) + 1; a++) {
      for (let b = cell(y[i]) - 1; b <= cell(y[i]) + 1; b++) {
        for (const j of cells.get(`${a},${b}`) ?? []) {
          const apart = Math.abs(i - j);
          if (apart < APART || (course.isLoop && n - apart < APART)) continue;
          const [dx, dy] = [x[j + 1] - x[j], y[j + 1] - y[j]];
          const long = dx * dx + dy * dy || 1;
          const f = ((x[i] - x[j]) * dx + (y[i] - y[j]) * dy) / long;
          if (f < 0 || f >= 1 || Math.abs(hx * dx + hy * dy) < ALONG * Math.hypot(hx, hy) * Math.sqrt(long)) continue;
          const w = 1 - smoothstep(1.5, BESIDE, Math.hypot(x[i] - x[j] - f * dx, y[i] - y[j] - f * dy));
          sum += w * (z[j] + f * (z[j + 1] - z[j]));
          weight += w;
        }
      }
    }
    even[i] = sum / weight;
  }
  return Object.assign(Object.create(course) as Course, { z: even });
}
