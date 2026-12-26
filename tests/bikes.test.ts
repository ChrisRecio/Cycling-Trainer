import { describe, expect, it } from 'vitest';
import { bikeGeometry } from '../src/renderer/world/bike';
import { BIKES, botBike } from '../src/shared/bikes';

describe('bikes', () => {
  it('gives every simulated rider a different one', () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => Object.values(botBike(i)).join('/'))); // 40 is the most a ride can have
    expect(seen.size).toBe(40);
  });

  it.each(BIKES.map((b) => b.id))('%s stands on its wheels where the rider sits', (id) => {
    const { frame, fittings, wheels } = bikeGeometry(id);
    for (const g of [frame, fittings, ...wheels]) {
      expect(g.attributes.position.array.every(Number.isFinite)).toBe(true);
      expect(g.attributes.normal.array.every(Number.isFinite)).toBe(true);
      g.computeBoundingBox();
    }
    const { min, max } = frame.boundingBox!;
    expect(min.y).toBeGreaterThan(0.2);
    expect(min.x).toBeCloseTo(-0.41, 1); // rear axle
    expect(max.x).toBeCloseTo(0.585, 1); // front axle
    expect(max.y).toBeLessThan(0.92);
    expect(wheels.every((w) => Math.abs(w.boundingBox!.max.y - 0.339) < 0.002)).toBe(true);
  });
});
