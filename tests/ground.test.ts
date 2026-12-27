import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readPack } from '../src/renderer/world/assets';
import { Ground, type HeightModel } from '../src/renderer/world/ground';
import { levelled } from '../src/renderer/world/level';
import { Course } from '../src/shared/course';
import { openCourse } from '../src/shared/roads';
import { bundled } from './helpers';

function measured(id: string): HeightModel {
  const file = fs.readFileSync(new URL(`../src/renderer/public/world/land-${id}.pack`, import.meta.url));
  const { meta, arrays } = readPack<Omit<HeightModel, 'decimetres' | 'trees' | 'bare'>>(new Uint8Array(file).buffer, id);
  return { ...meta, ...arrays } as HeightModel;
}

const ids = fs.readdirSync(new URL('../courses/', import.meta.url)).map((f) => f.replace('.json', ''));

describe.each([
  ...ids.map((id) => [id, 'real']),
  ['ironman-lake-placid', 'invented'], ['ironman-mont-tremblant', 'invented'],
])('land around %s, %s hills', (id, hills) => {
  const course = levelled(openCourse(bundled(id)));
  const ground = new Ground(course, hills === 'real' ? measured(id) : null);
  const beside = (d: number, offset: number) => {
    const p = course.centre(d);
    const h = course.segmentHeading(d);
    return { x: p.x + Math.sin(h) * offset, y: p.y - Math.cos(h) * offset, z: p.z };
  };

  it('knows how far away the road is, beyond the detailed search', () => {
    const every = Math.max(1, Math.round(60 / course.step));
    for (let i = -8; i < 40; i += 3) for (let j = -40; j < 40; j += 7) {
      const [x, y] = [i * 90, j * 90];
      let least = 5000;
      for (let k = 0; k < course.n; k += every) least = Math.min(least, Math.hypot(course.x[k] - x, course.y[k] - y));
      if (least > 300) expect(ground.sample(x, y).roadDistance).toBeCloseTo(least, 6);
    }
  });

  /** Between two connected roads the count of metres has a gap with no road in it. */
  const gap = (d: number) => course.gapAt(Math.floor(d / course.step));

  it('never covers the road', () => {
    for (let d = 0; d < course.lapLength; d += 53) {
      if (gap(d)) continue;
      for (const o of [-3.9, 0, 3.9]) {
        const p = beside(d, o);
        expect(ground.sample(p.x, p.y).height, `at ${d} m`).toBeLessThan(p.z - 0.05);
      }
    }
  });

  it('never covers the drawn road on bends', () => {
    for (let d = 0; d < course.lapLength; d += 29) {
      if (gap(d)) continue;
      for (const o of [-3.9, 0, 3.9]) {
        const p = course.lane(d, o);
        expect(ground.sample(p.x, p.y).height, `at ${d} m`).toBeLessThan(p.z);
      }
    }
  });

  it('has no cliffs', () => {
    // The top of Whiteface, the front of Lookout Mountain, the sea cliffs of Stanley Park, Wilmington Notch and the banks of the Rouge really are this steep.
    const steepest = ({ 'whiteface-mountain': 7.5, 'lookout-mountain': 8, 'stanley-park': 9.5, 'lake-placid-roads': 10, 'mont-tremblant-roads': 7.5 } as Record<string, number>)[id] ?? 6;
    for (let d = 0; d < course.lapLength; d += 2111) {
      if (gap(d)) continue;
      let prev: number | null = null;
      for (let o = 30; o < 1500; o += 5) {
        const p = beside(d, o);
        const { height } = ground.sample(p.x, p.y);
        if (prev !== null) expect(Math.abs(height - prev), `at ${d} m, ${o} m aside`).toBeLessThan(steepest);
        prev = height;
      }
    }
  });
});

describe('real woods and open ground', () => {
  /** Average along the road, a little way to each side. */
  const beside = (id: string, from: number, to: number) => {
    const course = new Course(bundled(id));
    const ground = new Ground(course, measured(id));
    const sum = { woods: 0, bare: 0, n: 0 };
    for (let d = from; d < to; d += 50) {
      for (const o of [-60, 60]) {
        const p = course.centre(d);
        const h = course.segmentHeading(d);
        const [x, y] = [p.x + Math.sin(h) * o, p.y - Math.cos(h) * o];
        sum.woods += ground.forest(x, y, 60);
        sum.bare += ground.bare(x, y);
        sum.n++;
      }
    }
    return { woods: sum.woods / sum.n, bare: sum.bare / sum.n };
  };

  it('crosses open lava on the highway out of Kona', () => {
    const { woods, bare } = beside('ironman-kona', 18000, 40000);
    expect(woods).toBeLessThan(0.15);
    expect(bare).toBeGreaterThan(0.5);
  });

  it('leaves the trees behind on Mount Washington', () => {
    expect(beside('mount-washington', 1500, 5000).woods).toBeGreaterThan(0.85);
    expect(beside('mount-washington', 9500, 12000).woods).toBeLessThan(0.1);
  });
});
