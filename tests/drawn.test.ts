import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { drawnCourse, drawnPoints, fromPixels, heightOf, heightPixels, toPixels, type LonLat } from '../src/shared/drawn';
import { bundled } from './helpers';

describe('drawing a route', () => {
  it('turns places into map pixels and back', () => {
    expect(toPixels([0, 0], 0)).toEqual({ x: 128, y: 128 });
    const p: LonLat = [-73.98, 44.28];
    const { x, y } = toPixels(p, 13);
    expect([Math.floor(x / 256), Math.floor(y / 256)]).toEqual([2412, 2969]);
    const back = fromPixels(x, y, 13);
    expect(back[0]).toBeCloseTo(p[0], 8);
    expect(back[1]).toBeCloseTo(p[1], 8);
  });

  it('reads heights between the pixels around a place', () => {
    const four = heightPixels(fromPixels(2412 * 256 + 256, 2969 * 256 + 10.75, 13)); // on the edge of two tiles
    expect(four.reduce((s, p) => s + p.share, 0)).toBeCloseTo(1, 6);
    expect(new Set(four.map((p) => p.tile))).toEqual(new Set(['2412/2969', '2413/2969']));
    expect(four[0]).toMatchObject({ px: 255, py: 10 });
    expect(four[0].share).toBeCloseTo(0.375, 3);
    expect(heightOf(129, 244, 128)).toBe(500.5);
  });

  it('makes a course with even hills, and fills the dip under a bridge', () => {
    const points = drawnPoints([[[-74, 44], [-74, 44.02]], [[-74, 44.02], [-73.98, 44.02]]]);
    const heights = points.map((_, i) => 100 + i * 0.6 - (i > 60 && i < 66 ? 12 : 0));
    const c = new Course(drawnCourse(points, heights, '  Hill road ', 'drawn-1'));
    expect(c.file.name).toBe('Hill road');
    expect(c.lapLength).toBeCloseTo(3823, -1);
    for (let d = 300; d < 3500; d += 100) expect(Math.abs(c.gradeAt(d) - 0.04)).toBeLessThan(0.013);
    expect(c.maxLaps).toBe(1);
  });

  it('keeps the climbing of a real course', () => {
    const file = bundled('ironman-lake-placid');
    const real = new Course(file);
    const drawn = new Course(drawnCourse(file.points.map(([lon, lat]) => [lon, lat]), file.points.map((p) => p[2]), '', 'x'));
    expect(drawn.file.name).toBe('My route');
    expect(Math.abs(drawn.gainPerLap / real.gainPerLap - 1)).toBeLessThan(0.12);
    expect(drawn.isLoop).toBe(true);
  });

  it('refuses routes that are too short or too long', () => {
    expect(() => drawnPoints([[[-74, 44], [-74, 44.001]]])).toThrow('500 metres');
    expect(() => drawnPoints([[[-74, 44], [-74, 47]]])).toThrow('200 km');
    expect(() => drawnPoints([])).toThrow('500 metres');
  });
});
