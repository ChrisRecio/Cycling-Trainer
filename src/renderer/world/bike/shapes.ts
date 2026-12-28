import * as THREE from 'three';

/** A carbon road bike facing +X. Contact points match tools/graphics/build_riders.py. */

export const WHEEL_R = 0.339;
export const WHEELS = [-0.41, 0.585];
export const BB = new THREE.Vector2(0, 0.275);
export const CRANK_R = 0.1725;
export const PEDAL_Z = 0.115;

export const BLACK = 0x15171a;
export const CARBON = 0x1d2024;
export const STEEL = 0xb4babf;
export const RUBBER = 0x1a1a1b;

export type V = [number, number, number];

export function paint(g: THREE.BufferGeometry, color: number, metal = 0): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color);
  const n = flat.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(colors, i * 3);
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  flat.setAttribute('metal', new THREE.BufferAttribute(new Float32Array(n).fill(metal), 1));
  flat.deleteAttribute('uv');
  return flat;
}

/** A tapered tube; `flat` narrows it sideways for an aero section. */
export function tube(a: V, b: V, r: number, r2 = r, flat = 1, sides = 14): THREE.BufferGeometry {
  const p = new THREE.Vector3(...a);
  const q = new THREE.Vector3(...b);
  const dir = q.clone().sub(p);
  const g = new THREE.CylinderGeometry(r2, r, dir.length(), sides, 1);
  g.scale(1, 1, flat);
  const y = dir.normalize();
  const z = new THREE.Vector3(0, 0, 1).addScaledVector(y, -y.z).normalize();
  g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z));
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}

export function curve(points: V[], r: number, steps = 24, sides = 10): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, r, sides);
}

export const ball = (at: V, r: number, s: V = [1, 1, 1]) => new THREE.SphereGeometry(r, 14, 10).scale(...s).translate(...at);
export const disc = (at: V, r: number, w: number, sides = 32) =>
  new THREE.CylinderGeometry(r, r, w, sides).rotateX(Math.PI / 2).translate(...at);

/** One slice of a shaped tube: where it is, half its depth, half its width. */
export type Slice = [x: number, y: number, z: number, depth: number, width: number];

/**
 * A tube whose section changes along its length. `square` above 2 flattens the section's sides, for
 * the cut-off aero shapes. `across` is the direction its width is measured in.
 */
export function loft(slices: Slice[], square = 2, across: V = [0, 0, 1], steps = slices.length > 2 ? 22 : 1,
  sides = 18): THREE.BufferGeometry {
  const path = new THREE.CatmullRomCurve3(slices.map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, 'centripetal');
  const pos: number[] = [];
  const index: number[] = [];
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const c = path.getPoint(u);
    const t = path.getTangent(u);
    const w = new THREE.Vector3(...across).addScaledVector(t, -t.dot(new THREE.Vector3(...across))).normalize();
    const n = new THREE.Vector3().crossVectors(w, t);
    const at = Math.min(slices.length - 2, Math.floor(u * (slices.length - 1)));
    const f = u * (slices.length - 1) - at;
    const depth = THREE.MathUtils.lerp(slices[at][3], slices[at + 1][3], f);
    const width = THREE.MathUtils.lerp(slices[at][4], slices[at + 1][4], f);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const p = c.clone().addScaledVector(n, bend(Math.cos(a)) * depth).addScaledVector(w, bend(Math.sin(a)) * width);
      pos.push(p.x, p.y, p.z);
      if (i === steps) continue;
      const q = i * sides + k;
      const r = i * sides + ((k + 1) % sides);
      index.push(q, r, q + sides, r, r + sides, q + sides);
    }
  }
  const last = steps * sides;
  for (let k = 1; k < sides - 1; k++) index.push(0, k + 1, k, last, last + k, last + k + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export const REAR: V = [-0.41, WHEEL_R, 0];
export const FRONT: V = [0.585, WHEEL_R, 0];
export const both = (f: (side: number) => void) => { f(-1); f(1); };

/** Takes a shape with its colour, and how much of it is bare metal. */
export type Add = (g: THREE.BufferGeometry, color?: number, metal?: number) => void;
