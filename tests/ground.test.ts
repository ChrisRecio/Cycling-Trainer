import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readPack } from '../src/renderer/world/assets';
import { Ground, type HeightModel } from '../src/renderer/world/ground';
import { Course } from '../src/shared/course';
import { bundled } from './helpers';

function measured(id: string): HeightModel {
  const file = fs.readFileSync(new URL(`../src/renderer/public/world/land-${id}.pack`, import.meta.url));
  const { meta, arrays } = readPack<Omit<HeightModel, 'decimetres'>>(new Uint8Array(file).buffer, id);
  return { ...meta, decimetres: arrays.decimetres as Int16Array };
}

const ids = fs.readdirSync(new URL('../courses/', import.meta.url)).map((f) => f.replace('.json', ''));

describe.each([
  ...ids.map((id) => [id, 'real']),
  ['ironman-lake-placid', 'invented'], ['ironman-mont-tremblant', 'invented'],
])('land around %s, %s hills', (id, hills) => {
  const course = new Course(bundled(id));
  const ground = new Ground(course, hills === 'real' ? measured(id) : null);
  const beside = (d: number, offset: number) => {
    const p = course.centre(d);
    const h = course.segmentHeading(d);
    return { x: p.x + Math.sin(h) * offset, y: p.y - Math.cos(h) * offset, z: p.z };
  };

  it('never covers the road', () => {
    for (let d = 0; d < course.lapLength; d += 53) {
      for (const o of [-3.9, 0, 3.9]) {
        const p = beside(d, o);
        expect(ground.sample(p.x, p.y).height, `at ${d} m`).toBeLessThan(p.z - 0.05);
      }
    }
  });

  it('never covers the drawn road on bends', () => {
    for (let d = 0; d < course.lapLength; d += 29) {
      for (const o of [-3.9, 0, 3.9]) {
        const p = course.lane(d, o);
        expect(ground.sample(p.x, p.y).height, `at ${d} m`).toBeLessThan(p.z);
      }
    }
  });

  it('has no cliffs', () => {
    // The top of Whiteface really is this steep.
    const steepest = id === 'whiteface-mountain' ? 7.5 : 6;
    for (let d = 0; d < course.lapLength; d += 2111) {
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
