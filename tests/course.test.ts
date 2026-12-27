import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { parseGpx } from '../src/shared/gpx';
import { findSegments } from '../src/shared/segments';
import { bundled, straight } from './helpers';

describe.each([
  // Reference: published course length and laps, and published turnaround positions (km into the lap).
  ['ironman-lake-placid', 180, 2, [11.9, 55.4]],
  ['ironman-mont-tremblant', 180, 2, [33, 58]],
  ['ironman-coeur-dalene', 180, 2, [11.1, 55.9]],
  ['ironman-kona', 180, 1, [7.1, 95]],
])('%s', (id, km, laps, turnarounds) => {
  const course = new Course(bundled(id));

  it('is within 2% of the race distance and closes into a loop', () => {
    const total = (course.lapLength * course.maxLaps) / 1000;
    expect(course.isLoop).toBe(true);
    expect(course.maxLaps).toBe(laps);
    expect(Math.abs(total - km) / km).toBeLessThan(0.02);
  });

  it('turns around where the race does', () => {
    turnarounds.forEach((at, i) => expect(Math.abs(course.file.markers![i].d / 1000 - at)).toBeLessThan(1.2));
  });

  it('has believable road gradients with no jumps', () => {
    for (let i = 0; i < course.n; i++) expect(Math.abs(course.grade[i])).toBeLessThan(0.13);
    for (let i = 1; i < course.n; i++) expect(Math.abs(course.grade[i] - course.grade[i - 1])).toBeLessThan(0.03);
  });

  it('slows riders to a safe speed at each U-turn', () => {
    for (const m of course.file.markers!) {
      const slowest = Math.min(...Array.from({ length: 9 }, (_, i) => course.safeSpeedAt(m.d - 60 + i * 15)));
      expect(slowest).toBeLessThan(6);
    }
  });

  it('draws bends as curves without kinks', () => {
    // The start is a switchback.
    let before: number | null = null;
    for (let d = 0; d < 3000; d += 1) {
      const a = course.lane(d, 0);
      const b = course.lane(d + 1, 0);
      const heading = Math.atan2(b.y - a.y, b.x - a.x);
      if (before !== null && Math.hypot(b.x - a.x, b.y - a.y) > 0.5) {
        expect(Math.abs(Math.sin(heading - before)), `at ${d} m`).toBeLessThan(0.3);
      }
      before = heading;
    }
  });

  it('moves the rider smoothly, including through U-turns and the lap line', () => {
    let prev = course.lane(0, 1.6);
    for (let d = 1; d < course.lapLength + 200; d += 1) {
      const p = course.lane(d, 1.6);
      expect(Math.hypot(p.x - prev.x, p.y - prev.y)).toBeLessThan(2.5);
      prev = p;
    }
  });

  it('has climbs and sprints that do not overlap', () => {
    const segments = findSegments(course);
    expect(segments.filter((s) => s.kind === 'climb').length).toBeGreaterThanOrEqual(4);
    expect(segments.filter((s) => s.kind === 'sprint').length).toBeGreaterThanOrEqual(3);
    segments.slice(1).forEach((s, i) => expect(s.start).toBeGreaterThanOrEqual(segments[i].end));
    for (const s of segments.filter((x) => x.kind === 'climb')) expect(s.avgGrade).toBeGreaterThanOrEqual(0.03);
  });
});

describe('shorter routes', () => {
  const ids = fs.readdirSync(new URL('../courses/', import.meta.url)).map((f) => f.replace('.json', '')).filter((id) => !id.startsWith('ironman-') && bundled(id).kind !== 'roads');

  it.each(ids)('%s is rideable', (id) => {
    const course = new Course(bundled(id));
    expect(course.file.id).toBe(id);
    expect(course.usualLaps).toBe(1);
    expect(course.isLoop).toBe(course.file.kind !== 'climb');
    expect(course.lapLength).toBeLessThan(50000);
    // These two are known for a last ramp steeper than anything else here.
    const steepest = ['mount-washington', 'mount-diablo'].includes(id) ? 0.17 : 0.13;
    for (let i = 0; i < course.n; i++) expect(Math.abs(course.grade[i])).toBeLessThan(steepest);
    for (let i = 1; i < course.n; i++) expect(Math.abs(course.grade[i] - course.grade[i - 1])).toBeLessThan(id === 'mount-washington' ? 0.035 : 0.03);
    let prev = course.lane(0, 1.6);
    for (let d = 1; d < course.lapLength + (course.isLoop ? 200 : 0); d += 1) {
      const p = course.lane(d, 1.6);
      expect(Math.hypot(p.x - prev.x, p.y - prev.y), `at ${d} m`).toBeLessThan(2.5);
      prev = p;
    }
  });

  // Published figures: the timed climb from the bridge to Skyline, the highway from Route 86 to the castle, the park loop,
  // the toll road from Route 16 to the summit, and the road up from the south gate.
  it.each([['old-la-honda', 5.4, 393], ['whiteface-mountain', 12.9, 1080], ['presque-isle', 21, null],
    ['mount-washington', 12.2, 1426], ['mount-diablo', 17.7, 1000]])('%s matches its published size', (id, km, climb) => {
    const course = new Course(bundled(id));
    expect(Math.abs(course.lapLength / 1000 - km) / km).toBeLessThan(0.03);
    if (climb) expect(Math.abs(course.gainPerLap - climb) / climb).toBeLessThan(0.05);
    if (climb && id !== 'mount-diablo') expect(findSegments(course)).toHaveLength(1);
  });

  it('has something flat, something rolling and something steep', () => {
    const kinds = new Set(ids.map((id) => bundled(id).kind));
    expect([...kinds].sort()).toEqual(['climb', 'flat', 'rolling']);
  });
});

describe('road past the ends', () => {
  it('stays put on a course that is not a loop', () => {
    const road = straight(1000, () => 100);
    expect(road.lane(-50, 0).y).toBeCloseTo(0, 3);
    expect(road.lane(5000, 0).y).toBeCloseTo(road.centre(5000).y, 3);
    expect(road.lane(500, 2).x).toBeCloseTo(2, 3);
  });
});

describe('GPX import', () => {
  const track = (points: string) => `<?xml version="1.0"?><gpx version="1.1"><trk><name>Hill &amp; dale</name><trkseg>${points}</trkseg></trk></gpx>`;
  const line = (ele: boolean) => Array.from({ length: 200 }, (_, i) =>
    `<trkpt lat="${44 + i * 0.0002}" lon="-74">${ele ? `<ele>${100 + i}</ele>` : ''}</trkpt>`).join('');

  it('reads position, height and name', () => {
    const c = new Course(parseGpx(track(line(true)), 'file', 'x'));
    expect(c.file.name).toBe('Hill & dale');
    expect(c.lapLength).toBeGreaterThan(4400);
    expect(c.lapLength).toBeLessThan(4450);
    expect(c.isLoop).toBe(false);
    expect(c.gradeAt(2000)).toBeCloseTo(1 / 22.24, 2);
  });

  it('explains files it cannot ride', () => {
    expect(() => parseGpx(track(line(false)), 'f', 'x')).toThrow(/no elevation/);
    expect(() => parseGpx('<html></html>', 'f', 'x')).toThrow(/not a GPX/);
    expect(() => parseGpx(track(''), 'f', 'x')).toThrow(/No track/);
  });
});

it('finds one climb on a single hill', () => {
  const c = straight(6000, (d) => 100 + Math.min(100, Math.max(0, d - 2000) * 0.05));
  const climbs = findSegments(c).filter((s) => s.kind === 'climb');
  expect(climbs).toHaveLength(1);
  expect(climbs[0].start).toBeGreaterThan(1900);
  expect(climbs[0].end).toBeLessThan(4150);
  expect(climbs[0].gain).toBeCloseTo(100, -1);
});
