import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Model } from './model';
import { BLACK, CARBON, disc, loft, paint, RUBBER, STEEL, tube, WHEEL_R } from './shapes';

/** `rim` is the radius where the rim ends and the spokes begin; 0 makes a solid disc wheel. */
export function wheel(rim: number, { metal: metalRim = false, tyre = 0.0135 }: Model, blades = false): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.TorusGeometry(WHEEL_R - tyre, tyre, 10, 56), RUBBER));
  if (tyre > 0.015) parts.push(paint(new THREE.TorusGeometry(WHEEL_R - tyre * 1.32, tyre * 0.86, 10, 56), 0xa87b4d)); // tan sidewalls
  const edge = WHEEL_R - tyre * 0.963; // where the rim meets the tyre
  const lathe = (profile: [number, number][]) => new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)),
    56).rotateX(Math.PI / 2);
  const color = metalRim ? 0xaeb3b8 : BLACK;
  if (rim) {
    // The rim, turned as a profile around the axle.
    const deep = edge - rim;
    const half: [number, number][] = [[rim, 0], [rim + deep * 0.08, 0.0065], [rim + deep * 0.42, 0.0125], [rim + deep * 0.85, 0.012],
      [edge, 0.0095]];
    parts.push(paint(lathe([...half, ...half.map(([r, z]): [number, number] => [r, -z]).reverse()]), color, metalRim ? 0.9 : 0));
    for (let i = 0; i < 3 && blades; i++) {
      const a = (i / 3) * Math.PI * 2;
      const at = (r: number, turn: number): [number, number] => [Math.cos(a + turn) * r, Math.sin(a + turn) * r];
      parts.push(paint(loft([[...at(0.01, 0), 0, 0.034, 0.02], [...at(0.12, 0.04), 0, 0.034, 0.0125], [...at(0.22, 0.08), 0, 0.04, 0.0115],
        [...at(rim + 0.012, 0.12), 0, 0.066, 0.0115]], 2.2), BLACK));
    }
    for (let i = 0; i < 24 && !blades; i++) {
      const a = (i / 24) * Math.PI * 2;
      const side = i % 2 ? 1 : -1;
      const lean = a + (i % 4 < 2 ? 0.35 : -0.35);
      parts.push(paint(tube([Math.cos(lean) * 0.02, Math.sin(lean) * 0.02, side * 0.03],
        [Math.cos(a) * (rim + 0.003), Math.sin(a) * (rim + 0.003), 0], 0.0011, 0.0011, 1, 4), 0x50545a, 0.6));
    }
  } else {
    for (const z of [-1, 1]) parts.push(paint(lathe([[0.012, z * 0.026], [0.09, z * 0.021], [0.24, z * 0.0145], [0.3, z * 0.0125],
      [0.326, z * 0.0095]]), 0x1b1d20));
  }
  if (!metalRim && edge > 0.325) { // decal
    const low = Math.max(rim + 0.016, 0.268);
    for (let i = 0; i < 6; i++) {
      if (i % 3 === 2) continue;
      for (const z of [-0.0142, 0.0142]) {
        parts.push(paint(new THREE.RingGeometry(low, Math.min(0.312, low + 0.02), 10, 1, (i / 6) * Math.PI * 2,
          0.5).rotateY(z < 0 ? Math.PI : 0).translate(0, 0, z), 0xd8dadc));
      }
    }
  }
  parts.push(paint(disc([0, 0, 0], 0.017, 0.075, 16), metalRim ? STEEL : BLACK, metalRim ? 0.9 : 0));
  if (!metalRim) {
    parts.push(paint(disc([0, 0, -0.034], 0.024, 0.006, 20), CARBON));
    parts.push(paint(new THREE.RingGeometry(0.052, 0.078, 40).translate(0, 0, -0.045), STEEL, 0.95));
    parts.push(paint(new THREE.RingGeometry(0.052, 0.078, 40).rotateY(Math.PI).translate(0, 0, -0.0465), STEEL, 0.95));
  }
  return mergeGeometries(parts);
}
