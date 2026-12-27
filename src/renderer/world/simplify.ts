import * as THREE from 'three';

/** Cubes along each axis that a corner's place is counted in: 45 metres of the smallest ones each way. */
const SPAN = 8192;

/**
 * A lighter copy of a shape for when it is far away. Corners that fall in the same small cube become one,
 * and triangles that collapse are left out. It shares all its data with the original except the triangle list.
 */
export function simplify(g: THREE.BufferGeometry, cube: number): THREE.BufferGeometry {
  const p = g.attributes.position;
  const c = g.attributes.color as THREE.BufferAttribute | undefined;
  const first = new Map<number, number>();
  const stand = new Uint32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    // Colours stay apart, so a thin stripe or a dark vent does not bleed into its surroundings.
    const tone = c ? Math.round((c.getX(i) + c.getY(i) * 2 + c.getZ(i) * 3) * 2) : 0;
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v / cube) + SPAN / 2);
    const key = ((x * SPAN + y) * SPAN + z) * 64 + tone;
    const have = first.get(key);
    if (have === undefined) first.set(key, i);
    stand[i] = have ?? i;
  }
  const out: number[] = [];
  const n = g.index ? g.index.count : p.count;
  const at = (i: number) => stand[g.index ? g.index.getX(i) : i];
  for (let i = 0; i < n; i += 3) {
    const [a, b, d] = [at(i), at(i + 1), at(i + 2)];
    if (a !== b && b !== d && d !== a) out.push(a, b, d);
  }
  const lite = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(g.attributes)) lite.setAttribute(name, attribute);
  Object.assign(lite.morphAttributes, g.morphAttributes);
  lite.morphTargetsRelative = g.morphTargetsRelative;
  lite.setIndex(out);
  g.computeBoundingSphere();
  lite.boundingSphere = g.boundingSphere;
  return lite;
}

const made = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry[]>();
/** Edge of the cube at each step away, in metres. The first is the shape itself. */
const CUBES = [0, 0.011, 0.03];

/** The shape at a level of detail: 0 is the full one. */
export function atLevel(g: THREE.BufferGeometry, level: number): THREE.BufferGeometry {
  let list = made.get(g);
  if (!list) made.set(g, list = [g]);
  return list[level] ??= simplify(g, CUBES[level]);
}
