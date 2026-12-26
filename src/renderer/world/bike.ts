import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A carbon road bike facing +X. Contact points match tools/graphics/build_riders.py. */

export const WHEEL_R = 0.339;
export const WHEELS = [-0.41, 0.585];
export const BB = new THREE.Vector2(0, 0.275);
export const CRANK_R = 0.1725;
export const PEDAL_Z = 0.115;

const BLACK = 0x15171a;
const CARBON = 0x1d2024;
const STEEL = 0xb4babf;
const RUBBER = 0x1a1a1b;

type V = [number, number, number];

function paint(g: THREE.BufferGeometry, color: number, metal = 0): THREE.BufferGeometry {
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
function tube(a: V, b: V, r: number, r2 = r, flat = 1, sides = 14): THREE.BufferGeometry {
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

function curve(points: V[], r: number, steps = 24, sides = 10): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, r, sides);
}

const ball = (at: V, r: number, s: V = [1, 1, 1]) => new THREE.SphereGeometry(r, 14, 10).scale(...s).translate(...at);
const disc = (at: V, r: number, w: number, sides = 32) => new THREE.CylinderGeometry(r, r, w, sides).rotateX(Math.PI / 2).translate(...at);

function wheel(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.TorusGeometry(WHEEL_R - 0.0135, 0.0135, 10, 56), RUBBER));
  // Deep carbon rim, turned as a profile around the axle.
  const profile = [[0.272, 0], [0.276, 0.007], [0.295, 0.0125], [0.318, 0.012], [0.326, 0.0095], [0.326, -0.0095], [0.318, -0.012], [0.295, -0.0125], [0.276, -0.007], [0.272, 0]]
    .map(([r, z]) => new THREE.Vector2(r, z));
  parts.push(paint(new THREE.LatheGeometry(profile, 56).rotateX(Math.PI / 2), BLACK));
  for (let i = 0; i < 6; i++) { // rim decal
    const a = (i / 6) * Math.PI * 2;
    if (i % 3 === 2) continue;
    for (const z of [-0.0133, 0.0133]) {
      parts.push(paint(new THREE.RingGeometry(0.292, 0.306, 10, 1, a, 0.5).rotateY(z < 0 ? Math.PI : 0).translate(0, 0, z), 0xd8dadc));
    }
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const side = i % 2 ? 1 : -1;
    const lean = a + (i % 4 < 2 ? 0.35 : -0.35);
    parts.push(paint(tube([Math.cos(lean) * 0.02, Math.sin(lean) * 0.02, side * 0.03], [Math.cos(a) * 0.275, Math.sin(a) * 0.275, 0], 0.0011, 0.0011, 1, 4), 0x50545a, 0.6));
  }
  parts.push(paint(disc([0, 0, 0], 0.017, 0.075, 16), BLACK));
  parts.push(paint(disc([0, 0, -0.034], 0.024, 0.006, 20), CARBON));
  parts.push(paint(new THREE.RingGeometry(0.052, 0.078, 40).translate(0, 0, -0.045), STEEL, 0.95));
  parts.push(paint(new THREE.RingGeometry(0.052, 0.078, 40).rotateY(Math.PI).translate(0, 0, -0.0465), STEEL, 0.95));
  return mergeGeometries(parts);
}

function frame(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry) => parts.push(paint(g, 0xffffff));
  const seatTop: V = [-0.16, 0.8, 0];
  const headTop: V = [0.41, 0.845, 0];
  const headLow: V = [0.45, 0.7, 0];
  add(tube([0, 0.275, 0], seatTop, 0.026, 0.021, 0.62));
  add(tube([0.01, 0.285, 0], [0.435, 0.735, 0], 0.036, 0.031, 0.68));
  add(tube([-0.155, 0.775, 0], [0.412, 0.822, 0], 0.017, 0.023, 0.75));
  add(tube(headLow, headTop, 0.029, 0.025, 0.85));
  add(ball([0.446, 0.715, 0], 0.031, [1, 1, 0.85]));
  add(disc([0, 0.275, 0], 0.031, 0.085, 24));
  for (const z of [-1, 1]) {
    add(curve([[0.0, 0.272, z * 0.028], [-0.14, 0.29, z * 0.04], [-0.41, WHEEL_R, z * 0.066]], 0.0115, 12, 8));
    add(curve([[-0.128, 0.68, z * 0.012], [-0.18, 0.62, z * 0.034], [-0.41, WHEEL_R + 0.004, z * 0.066]], 0.0082, 12, 8));
    add(curve([[0.452, 0.695, z * 0.012], [0.47, 0.64, z * 0.038], [0.535, 0.46, z * 0.052], [0.585, WHEEL_R, z * 0.056]], 0.0145, 14, 8));
  }
  return mergeGeometries(parts);
}

function fittings(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color = BLACK, metal = 0) => parts.push(paint(g, color, metal));
  // Seat post and saddle.
  add(tube([-0.155, 0.785, 0], [-0.207, 0.945, 0], 0.0175, 0.0175, 0.62), CARBON);
  add(new THREE.BoxGeometry(0.045, 0.018, 0.03).translate(-0.21, 0.945, 0));
  for (const z of [-0.019, 0.019]) add(curve([[-0.3, 0.972, z], [-0.25, 0.948, z], [-0.17, 0.948, z], [-0.1, 0.965, z * 0.6]], 0.0035, 12, 6), STEEL, 0.9);
  const saddle = new THREE.SphereGeometry(1, 28, 14);
  const p = saddle.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const t = (x + 1) / 2; // 0 at the back, 1 at the nose
    const width = 0.017 + 0.054 * Math.pow(1 - THREE.MathUtils.smoothstep(t, 0.08, 0.72), 1.2);
    const y = p.getY(i);
    p.setXYZ(i, -0.215 + x * 0.131, 0.969 + (y > 0 ? y * 0.017 : y * 0.012) + 0.007 * (1 - t) ** 3, p.getZ(i) * width / Math.max(0.35, Math.sqrt(1 - x * x * 0.8)));
  }
  saddle.computeVertexNormals();
  add(saddle, 0x101113);
  // Stem, spacers and drop bars.
  add(tube([0.41, 0.845, 0], [0.4, 0.888, 0], 0.019), CARBON);
  add(tube([0.402, 0.882, 0], [0.487, 0.905, 0], 0.018, 0.017), CARBON);
  for (const z of [-1, 1]) {
    add(tube([0.49, 0.907, 0], [0.488, 0.909, z * 0.17], 0.0155, 0.0135), CARBON);
    add(curve([
      [0.488, 0.909, z * 0.165], [0.492, 0.909, z * 0.195], [0.53, 0.911, z * 0.206], [0.572, 0.897, z * 0.208],
      [0.592, 0.85, z * 0.211], [0.566, 0.802, z * 0.215], [0.515, 0.788, z * 0.218], [0.462, 0.785, z * 0.219],
    ], 0.0158, 40, 10), 0x202226);
    // Brake hood and lever.
    add(curve([[0.535, 0.914, z * 0.206], [0.585, 0.928, z * 0.206], [0.622, 0.944, z * 0.205], [0.634, 0.972, z * 0.204]], 0.0185, 16, 12), 0x191a1c);
    add(ball([0.634, 0.972, z * 0.204], 0.0185, [1, 1, 0.9]), 0x191a1c);
    add(curve([[0.628, 0.945, z * 0.208], [0.642, 0.9, z * 0.212], [0.634, 0.835, z * 0.218], [0.612, 0.8, z * 0.222]], 0.0062, 16, 6), 0x2b2e33, 0.4);
  }
  add(new THREE.BoxGeometry(0.052, 0.012, 0.036).rotateZ(0.22).translate(0.545, 0.93, 0), 0x0b0c0e); // head unit
  add(new THREE.BoxGeometry(0.04, 0.002, 0.028).rotateZ(0.22).translate(0.543, 0.937, 0), 0x7fa0b0);
  add(curve([[0.6, 0.925, 0.2], [0.64, 0.86, 0.12], [0.6, 0.78, 0.04], [0.47, 0.76, 0.02]], 0.0024, 20, 5));
  add(curve([[0.6, 0.925, -0.2], [0.65, 0.86, -0.1], [0.6, 0.79, -0.03], [0.47, 0.75, -0.02]], 0.0024, 20, 5));
  // Bottles.
  const bottle = (a: V, b: V, c: number) => {
    const at = (t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0];
    add(tube(at(0), at(0.78), 0.0365, 0.0365, 1, 20), c);
    add(tube(at(0.78), at(0.88), 0.0365, 0.026, 1, 20), 0x202327);
    add(tube(at(0.88), at(1), 0.013, 0.011), 0x202327);
    for (const z of [-0.035, 0.035]) add(tube([at(0.05)[0], at(0.05)[1], z], [at(0.5)[0], at(0.5)[1], z * 1.08], 0.004), CARBON);
  };
  bottle([0.115, 0.462, 0], [0.245, 0.602, 0], 0xe9ecee);
  bottle([-0.035, 0.395, 0], [-0.012, 0.415, 0], 0x15171a);
  bottle([-0.024, 0.436, 0], [-0.052, 0.605, 0], 0xd9dde0);
  // Cassette, derailleur and chain.
  for (let i = 0; i < 9; i++) add(disc([-0.41, WHEEL_R, 0.024 + i * 0.0036], 0.058 - i * 0.0042, 0.0018, 26), 0x8e949a, 0.9);
  add(curve([[-0.41, WHEEL_R - 0.01, 0.07], [-0.425, 0.285, 0.076], [-0.4, 0.25, 0.066]], 0.011, 10, 8), CARBON);
  add(tube([-0.4, 0.262, 0.05], [-0.362, 0.185, 0.05], 0.009, 0.009, 0.5), CARBON);
  for (const q of [[-0.398, 0.258], [-0.364, 0.188]] as const) add(disc([q[0], q[1], 0.044], 0.021, 0.005, 14), 0x2a2d31);
  add(tube([-0.405, WHEEL_R + 0.04, 0.042], [-0.01, 0.377, 0.042], 0.0032, 0.0032, 1, 5), 0x6d7277, 0.9);
  add(tube([-0.362, 0.168, 0.042], [0.01, 0.174, 0.042], 0.0032, 0.0032, 1, 5), 0x6d7277, 0.9);
  // Brake calipers and a rear light.
  add(new THREE.BoxGeometry(0.05, 0.028, 0.022).rotateZ(-0.3).translate(-0.345, 0.372, -0.052));
  add(new THREE.BoxGeometry(0.028, 0.055, 0.022).rotateZ(0.2).translate(0.552, 0.405, -0.055));
  add(new THREE.BoxGeometry(0.018, 0.045, 0.024).rotateZ(0.3).translate(-0.222, 0.878, 0), 0xc2151b);
  return mergeGeometries(parts);
}

/** Chainrings and both crank arms, turning about the bottom bracket. */
function cranks(): THREE.BufferGeometry {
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

const pedal = () => paint(new THREE.BoxGeometry(0.068, 0.013, 0.058).translate(0.006, -0.002, 0), 0x202327);

export const bikeGeometry = (() => {
  let made: { frame: THREE.BufferGeometry; fittings: THREE.BufferGeometry; wheel: THREE.BufferGeometry; cranks: THREE.BufferGeometry; pedal: THREE.BufferGeometry } | null = null;
  return () => (made ??= { frame: frame(), fittings: fittings(), wheel: wheel(), cranks: cranks(), pedal: pedal() });
})();

/** Shared by everything on the bike that is not painted frame. */
export const partsMaterial = (() => {
  let made: THREE.MeshStandardMaterial | null = null;
  return () => {
    if (made) return made;
    made = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 1, side: THREE.DoubleSide });
    made.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float metal; varying float vMetal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMetal = metal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vMetal;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMetal;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.28, vMetal);');
    };
    return made;
  };
})();
