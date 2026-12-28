import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { Course } from '../src/shared/course';
import { readPack } from '../src/renderer/world/assets';
import { Ground, type HeightModel } from '../src/renderer/world/ground';
import { type LandmarkData, Landmarks } from '../src/renderer/world/landmarks';
import { unpack } from '../src/renderer/world/landmarks/site';
import { RunMap } from '../src/renderer/world/runs';
import { area, inset, type Point, Solid } from '../src/renderer/world/solid';

const data = JSON.parse(readFileSync('src/renderer/public/world/landmarks.json', 'utf8')) as LandmarkData;
const ride = (id: string) => {
  const course = new Course(JSON.parse(readFileSync(`courses/${id}.json`, 'utf8')));
  const file = readFileSync(`src/renderer/public/world/land-${id}.pack`);
  const pack = readPack<object>(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, id);
  const ground = new Ground(course, { ...pack.meta, ...pack.arrays } as unknown as HeightModel);
  return { course, ground, marks: new Landmarks(course, ground, data) };
};
const SQUARE: Point[] = [[0, 0], [20, 0], [20, 20], [0, 20]];

describe('landmarks', () => {
  it('reads outlines back to longitude and latitude', () => {
    expect(unpack([-7396704, 4425488, 100, -50])).toEqual([[-73.96704, 44.25488], [-73.96604, 44.25438]]);
    const [lon, lat] = unpack(data.sites['Whiteface Castle'])[0];
    expect(Math.hypot(lon + 73.906, lat - 44.367)).toBeLessThan(0.002);
  });

  it('stands the ski jumps beside the road into Lake Placid, where no tree grows', () => {
    for (const id of ['river-road', 'ironman-lake-placid']) {
      const { course, ground, marks } = ride(id);
      const [x, y] = course.fromLonLat(-73.9667, 44.2549);
      const jumps = marks.groups.find((g) => Math.hypot(g.userData.wx - x, g.userData.wy - y) < 1)!;
      const box = (jumps.children[0] as THREE.Mesh).geometry;
      box.computeBoundingBox();
      const base = ground.sample(x, y).height;
      expect(box.boundingBox!.max.y - base).toBeGreaterThan(55);
      expect(box.boundingBox!.max.y - base).toBeLessThan(100);
      expect(ground.taken(x, y)).toBe(true);
      expect(ground.forest(x, y, 300)).toBe(0);
      marks.show({ x, y, z: base });
      expect(jumps.visible).toBe(true);
      marks.show({ x: x + 20000, y, z: base });
      expect(jumps.visible).toBe(false);
    }
  });

  it('builds nothing on or over the road itself', () => {
    for (const id of ['whiteface-mountain', 'mount-washington', 'mount-diablo', 'presque-isle', 'stanley-park', 'lookout-mountain', 'tremblant-village']) {
      const { ground, marks } = ride(id);
      expect(marks.groups.length, id).toBeGreaterThan(0);
      for (const g of marks.groups) for (const m of g.children as THREE.Mesh[]) {
        const p = m.geometry.attributes.position;
        for (let i = 0; i < p.count; i += 3) {
          const s = ground.sample(g.userData.wx + p.getX(i), g.userData.wy - p.getZ(i));
          if (s.roadDistance < 4) expect(p.getY(i) - s.roadHeight, `${id} at ${g.userData.wx + p.getX(i)}, ${g.userData.wy - p.getZ(i)}`).toBeGreaterThan(5);
        }
      }
    }
  });

  it('leaves far courses alone', () => {
    const { marks } = ride('old-la-honda');
    expect(marks.groups).toHaveLength(0);
    expect(marks.runs).toBeNull();
  });

  it('cuts ski runs through the woods', () => {
    const map = new RunMap([[[0, 0], [400, 0]]], [[[600, -50], [700, -50], [700, 50], [600, 50]]]);
    expect(map.at(200, 0)).toBe(1);
    expect(map.at(200, 60)).toBe(0);
    expect(map.at(650, 0)).toBe(1);
    expect(map.at(520, 0)).toBe(0);
    expect(map.at(-9999, 0)).toBe(0);
  });

  it('shapes walls and roofs', () => {
    expect(area(inset(SQUARE, 3))).toBeCloseTo(196, 5);
    expect(area(inset(SQUARE, -1))).toBeCloseTo(484, 5);
    const s = new Solid();
    s.prism(SQUARE, 0, 10, { r: 1, g: 1, b: 1 } as THREE.Color, { rise: 4, run: 6 });
    const g = s.geometry();
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBe(14);
    // Every wall faces outwards.
    const { position: p, normal: n } = g.attributes;
    for (let i = 0; i < 24; i++) expect((p.getX(i) - 10) * n.getX(i) + (p.getZ(i) + 10) * n.getZ(i)).toBeGreaterThan(0);
  });
});
