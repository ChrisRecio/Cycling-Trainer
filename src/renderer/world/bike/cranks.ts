import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BLACK, CARBON, CRANK_R, disc, paint, STEEL, tube } from './shapes';

/** Chainrings and both crank arms, turning about the bottom bracket. */
export function cranks(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const ring = (r: number, z: number, c: number) => {
    parts.push(paint(new THREE.TorusGeometry(r - 0.006, 0.0055, 6, 48).scale(1, 1, 0.45).translate(0, 0, z), c, 0.75));
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      parts.push(paint(new THREE.BoxGeometry(0.005, 0.006, 0.002).rotateZ(a).translate(Math.cos(a) * r, Math.sin(a) * r, z), c, 0.75));
    }
  };
  ring(0.103, 0.045, 0x3d4146);
  ring(0.074, 0.037, 0x3d4146);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.5;
    parts.push(paint(tube([0, 0, 0.047], [Math.cos(a) * 0.1, Math.sin(a) * 0.1, 0.045], 0.013, 0.008, 0.4), BLACK));
  }
  parts.push(paint(disc([0, 0, 0], 0.0145, 0.15, 16), CARBON));
  parts.push(paint(tube([0, 0, 0.064], [CRANK_R, 0, 0.074], 0.0165, 0.0125, 0.55), BLACK));
  parts.push(paint(tube([0, 0, -0.064], [-CRANK_R, 0, -0.074], 0.0165, 0.0125, 0.55), BLACK));
  for (const s of [1, -1]) {
    parts.push(paint(disc([s * CRANK_R, 0, s * 0.074], 0.013, 0.013, 14), BLACK));
    parts.push(paint(disc([s * CRANK_R, 0, s * 0.095], 0.0055, 0.05, 10), STEEL, 0.9));
  }
  return mergeGeometries(parts);
}

export const pedal = () => paint(new THREE.BoxGeometry(0.068, 0.013, 0.058).translate(0.006, -0.002, 0), 0x202327);
