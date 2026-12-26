import type { Course } from '../../shared/course';
import { fbm, noise, smoothstep } from './noise';

const CELL = 120;
const REACH = 240; // metres from the road that follow its exact height
const COARSE = 700;

export interface GroundPoint { height: number; roadDistance: number }

/**
 * Land around the course. It meets the road at the road's real elevation, follows the
 * course's general height farther out, and adds invented hills that grow with distance.
 */
export class Ground {
  private readonly cells = new Map<number, number[]>();
  private readonly coarse = new Map<number, [number, number, number][]>();

  constructor(private readonly course: Course) {
    for (let i = 0; i < course.n - 1; i++) push(this.cells, key(course.x[i], course.y[i], CELL), i);
    const every = Math.max(1, Math.round(60 / course.step));
    for (let i = 0; i < course.n; i += every) {
      push(this.coarse, key(course.x[i], course.y[i], COARSE), [course.x[i], course.y[i], course.z[i]]);
    }
  }

  sample(x: number, y: number, sink = 0): GroundPoint {
    const { course } = this;
    let near = Infinity;
    let wSum = 0;
    let zSum = 0;
    let lowest = Infinity; // of the roads passing right here, as at a junction
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let a = cx - 2; a <= cx + 2; a++) {
      for (let b = cy - 2; b <= cy + 2; b++) {
        const list = this.cells.get(a * 100003 + b);
        if (!list) continue;
        for (const i of list) {
          const dx = course.x[i + 1] - course.x[i];
          const dy = course.y[i + 1] - course.y[i];
          const len2 = dx * dx + dy * dy || 1;
          const f = Math.min(1, Math.max(0, ((x - course.x[i]) * dx + (y - course.y[i]) * dy) / len2));
          const ex = x - course.x[i] - f * dx;
          const ey = y - course.y[i] - f * dy;
          const d2 = ex * ex + ey * ey;
          if (d2 < near) near = d2;
          const w = 1 / ((d2 + 1) * (d2 + 1));
          wSum += w;
          const z = course.z[i] + f * (course.z[i + 1] - course.z[i]);
          zSum += w * z;
          if (d2 < 49) lowest = Math.min(lowest, z);
        }
      }
    }
    const d = Math.sqrt(near) < 150 ? Math.sqrt(near) : this.farDistance(x, y, Math.sqrt(near));
    const far = smoothstep(22, REACH - 10, d);
    let height = 0;
    if (far < 1) height += (1 - far) * (zSum / wSum);
    if (far > 0) height += far * this.regional(x, y);
    height += this.hills(x, y, d);
    if (d < 24) height -= (0.35 + sink) * (1 - smoothstep(12, 24, d));
    return { height: Math.min(height, lowest - 0.2 - sink), roadDistance: d };
  }

  /** Distance to the road beyond the detailed search, blended so the land has no steps. */
  private farDistance(x: number, y: number, near: number): number {
    let best = 2 * COARSE;
    const cx = Math.floor(x / COARSE);
    const cy = Math.floor(y / COARSE);
    for (let a = cx - 2; a <= cx + 2; a++) {
      for (let b = cy - 2; b <= cy + 2; b++) {
        for (const [px, py] of this.coarse.get(a * 100003 + b) ?? []) best = Math.min(best, Math.hypot(x - px, y - py));
      }
    }
    const k = smoothstep(150, REACH, near);
    return k < 1 ? near * (1 - k) + best * k : best;
  }

  /** The course's own height, blurred over a wide area. */
  private regional(x: number, y: number): number {
    let wSum = 0;
    let zSum = 0;
    const cx = Math.floor(x / COARSE);
    const cy = Math.floor(y / COARSE);
    for (let a = cx - 3; a <= cx + 3; a++) {
      for (let b = cy - 3; b <= cy + 3; b++) {
        for (const [px, py, pz] of this.coarse.get(a * 100003 + b) ?? []) {
          const d2 = (x - px) ** 2 + (y - py) ** 2;
          const w = Math.max(0, 1 - d2 / (2.9 * COARSE) ** 2) ** 2 / (d2 + 90000);
          wSum += w;
          zSum += w * pz;
        }
      }
    }
    return wSum > 0 ? zSum / wSum : this.course.minZ;
  }

  private hills(x: number, y: number, d: number): number {
    const dist = Math.min(d, 2 * COARSE);
    const rolling = (fbm(x / 260, y / 260, 3) - 0.42) * 34 * smoothstep(24, 260, dist);
    const ridge = 1 - Math.abs(2 * fbm(x / 1500 + 40, y / 1500, 3) - 1);
    return rolling + ridge ** 3 * 210 * smoothstep(180, 2 * COARSE, dist);
  }

  /** 0 = open meadow, 1 = dense forest. */
  forest(x: number, y: number): number {
    return smoothstep(0.36, 0.58, noise(x / 330 + 5, y / 330) * 0.7 + noise(x / 90, y / 90 + 3) * 0.3);
  }
}

function key(x: number, y: number, size: number): number {
  return Math.floor(x / size) * 100003 + Math.floor(y / size);
}

function push<T>(map: Map<number, T[]>, k: number, v: T): void {
  const list = map.get(k);
  if (list) list.push(v); else map.set(k, [v]);
}
