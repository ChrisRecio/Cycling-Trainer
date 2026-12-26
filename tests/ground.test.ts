import { describe, expect, it } from 'vitest';
import { Ground } from '../src/renderer/world/ground';
import { Course } from '../src/shared/course';
import { bundled } from './helpers';

describe.each(['ironman-lake-placid', 'ironman-mont-tremblant'])('land around %s', (id) => {
  const course = new Course(bundled(id));
  const ground = new Ground(course);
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
    for (let d = 0; d < course.lapLength; d += 2111) {
      let prev: number | null = null;
      for (let o = 30; o < 1500; o += 5) {
        const p = beside(d, o);
        const { height } = ground.sample(p.x, p.y);
        if (prev !== null) expect(Math.abs(height - prev), `at ${d} m, ${o} m aside`).toBeLessThan(6);
        prev = height;
      }
    }
  });
});
