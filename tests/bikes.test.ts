import { describe, expect, it } from 'vitest';
import { bikeGeometry, hasAeroBars } from '../src/renderer/world/bike';
import { BIKES, botBike, ridesTucked } from '../src/shared/bikes';

describe('bikes', () => {
  it('gives every simulated rider a different one', () => {
    const seen = new Set(Array.from({ length: 40 }, (_, i) => Object.values(botBike(i)).join('/'))); // 40 is the most a ride can have
    expect(seen.size).toBe(40);
  });

  it('puts some of the first eight simulated riders on aero bars, but not most', () => {
    const count = Array.from({ length: 8 }, (_, i) => botBike(i).bike).filter(hasAeroBars).length;
    expect(count).toBeGreaterThanOrEqual(2);
    expect(count).toBeLessThanOrEqual(4);
  });

  it('keeps simulated riders on the aero bars only at speed on gentle roads', () => {
    expect(ridesTucked(false, 10, 0)).toBe(true);
    expect(ridesTucked(false, 5, 0)).toBe(false);
    expect(ridesTucked(true, 10, 0.08)).toBe(false); // climb
    expect(ridesTucked(true, 18, -0.08)).toBe(false); // steep descent
    expect(ridesTucked(true, 7, 0.03)).toBe(true); // no fidgeting around the limits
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
