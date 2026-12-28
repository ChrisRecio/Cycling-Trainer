import * as THREE from 'three';
import { BLACK, CONCRETE, GLASS } from './paints';
import type { Site } from './site';

export function lighthouse(site: Site, lon: number, lat: number,
  o: { tall: number; wide: number; top: number; sides: number; colour: THREE.Color; band?: THREE.Color; lamp?: THREE.Color; turn?: number }): void {
  const p = site.at(lon, lat);
  if (!site.near(p, 5000)) return;
  const { tall, wide, top, sides, colour, band, lamp = BLACK, turn = 0 } = o;
  site.ground.clear(p, 10);
  site.glimpse(p, 420);
  site.place(p, 6000, ({ solid }) => {
    const spot = site.ground.sample(...p);
    const h = spot.lake ? spot.lake.level + 1.5 : spot.height;
    const k = sides === 4 ? Math.SQRT1_2 : 0.5; // a square's corners stand farther out than its walls
    const ring = (up: number) => (wide + (top - wide) * (up / tall)) * k;
    const m = new THREE.Matrix4().makeRotationY(turn + (sides === 4 ? Math.PI / 4 : 0)).setPosition(0, h, 0);
    const part = (low: number, high: number, r0: number, r1: number, c: THREE.Color) => {
      solid.add(new THREE.CylinderGeometry(r1, r0, high - low, sides, 1).translate(0, (low + high) / 2, 0).toNonIndexed(), m, c);
    };
    part(-4, 0, wide * k * 1.25, wide * k * 1.25, CONCRETE);
    if (band) { part(0, tall * 0.55, ring(0), ring(tall * 0.55), colour); part(tall * 0.55, tall * 0.75, ring(tall * 0.55),
      ring(tall * 0.75), band); part(tall * 0.75, tall, ring(tall * 0.75), ring(tall), colour); } else part(0, tall, ring(0),
      ring(tall), colour);
    part(tall, tall + 0.35, top * 0.95, top * 0.95, lamp);
    solid.turned(0, 0, h + tall + 0.35, [[top * 0.36, 0], [top * 0.36, 2]], GLASS, 10);
    solid.turned(0, 0, h + tall + 2.3, [[top * 0.5, 0], [top * 0.12, 0.9], [0, 1.5]], lamp, 10);
  });
}
