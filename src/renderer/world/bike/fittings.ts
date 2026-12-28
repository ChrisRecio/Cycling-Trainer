import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { handlebars } from './handlebars';
import { luggage } from './luggage';
import type { Model } from './model';
import { type Add, BLACK, both, CARBON, curve, disc, loft, paint, STEEL, tube, type V, WHEEL_R } from './shapes';

/** Everything that is not painted frame, wheels or cranks. */
export function fittings(model: Model): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add: Add = (g, color = BLACK, metal = 0) => parts.push(paint(g, color, metal));
  seat(model, add);
  handlebars(model.bars, add);
  bottles(model, add);
  if (model.luggage) luggage(add);
  drivetrain(model, add);
  if (model.bars === 'steel') rimBrakes(add);
  else discBrakes(add);
  add(new THREE.BoxGeometry(0.018, 0.045, 0.024).rotateZ(0.3).translate(-0.193 - model.post[0], 0.878, 0), 0xc2151b); // rear light
  return mergeGeometries(parts);
}

/** Bare metal on a steel bike, carbon on the others. */
const bare = ({ bars }: Model): [color: number, metal: number] => (bars === 'steel' ? [STEEL, 0.9] : [CARBON, 0]);

function seat(model: Model, add: Add): void {
  const [depth, width] = model.post;
  add(loft([[...model.postLow, depth, width], [-0.207, 0.945, 0, depth * 0.9, width]], depth > 0.02 ? 3 : 2), ...bare(model));
  add(new THREE.BoxGeometry(0.045, 0.018, 0.03).translate(-0.21, 0.945, 0));
  for (const z of [-0.019, 0.019]) add(curve([[-0.3, 0.972, z], [-0.25, 0.948, z], [-0.17, 0.948, z], [-0.1, 0.965, z * 0.6]], 0.0035, 12,
    6), STEEL, 0.9);
  const saddle = new THREE.SphereGeometry(1, 28, 14);
  const p = saddle.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y] = [p.getX(i), p.getY(i)];
    const t = (x + 1) / 2; // 0 at the back, 1 at the nose
    const wide = 0.017 + 0.054 * Math.pow(1 - THREE.MathUtils.smoothstep(t, 0.08, 0.72), 1.2);
    const high = 0.969 + (y > 0 ? y * 0.017 : y * 0.012) + 0.007 * (1 - t) ** 3;
    p.setXYZ(i, -0.215 + x * 0.131, high, p.getZ(i) * wide / Math.max(0.35, Math.sqrt(1 - x * x * 0.8)));
  }
  saddle.computeVertexNormals();
  add(saddle, model.bars === 'steel' ? 0x5a3a24 : 0x101113);
}

function bottle(add: Add, a: V, b: V, color: number): void {
  const at = (t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0];
  add(tube(at(0), at(0.78), 0.0365, 0.0365, 1, 20), color);
  add(tube(at(0.78), at(0.88), 0.0365, 0.026, 1, 20), 0x202327);
  add(tube(at(0.88), at(1), 0.013, 0.011), 0x202327);
  for (const z of [-0.035, 0.035]) add(tube([at(0.05)[0], at(0.05)[1], z], [at(0.5)[0], at(0.5)[1], z * 1.08], 0.004), CARBON);
}

function bottles({ bottles: kind, post: [depth] }: Model, add: Add): void {
  const deep = depth > 0.02; // the seat tube reaches farther forward
  if (kind === 'one' || kind === 'two' || kind === 'down') bottle(add, [0.107, 0.47, 0], [0.237, 0.61, 0], 0xe9ecee);
  if (kind === 'two') {
    const [low, high] = deep ? [0.014, 0.016] : [0, 0];
    bottle(add, [-0.035 + low, 0.395, 0], [-0.012 + low, 0.415, 0], 0x15171a);
    bottle(add, [-0.024 + high, 0.436, 0], [-0.052 + high, 0.605, 0], 0xd9dde0);
  } else if (kind === 'one' || kind === 'box') {
    add(curve([[-0.285, 0.955, 0], [-0.31, 0.93, 0], [-0.318, 0.96, 0]], 0.009, 10, 8), CARBON);
    bottle(add, [-0.315, 0.9, 0], [-0.375, 1.05, 0], 0xd9dde0); // behind the saddle
  }
}

/** Cassette, derailleur and chain. */
function drivetrain(model: Model, add: Add): void {
  for (let i = 0; i < 9; i++) add(disc([-0.41, WHEEL_R, 0.024 + i * 0.0036], 0.058 - i * 0.0042, 0.0018, 26), 0x8e949a, 0.9);
  add(curve([[-0.41, WHEEL_R - 0.01, 0.07], [-0.425, 0.285, 0.076], [-0.4, 0.25, 0.066]], 0.011, 10, 8), ...bare(model));
  add(tube([-0.4, 0.262, 0.05], [-0.362, 0.185, 0.05], 0.009, 0.009, 0.5), ...bare(model));
  for (const q of [[-0.398, 0.258], [-0.364, 0.188]] as const) add(disc([q[0], q[1], 0.044], 0.021, 0.005, 14), 0x2a2d31);
  add(tube([-0.405, WHEEL_R + 0.04, 0.042], [-0.01, 0.377, 0.042], 0.0032, 0.0032, 1, 5), 0x6d7277, 0.9);
  add(tube([-0.362, 0.168, 0.042], [0.01, 0.174, 0.042], 0.0032, 0.0032, 1, 5), 0x6d7277, 0.9);
}

function rimBrakes(add: Add): void {
  both((z) => {
    add(curve([[0.475, 0.705, z * 0.004], [0.492, 0.7, z * 0.026], [0.497, 0.662, z * 0.026]], 0.006, 12, 6), STEEL, 0.9);
    add(curve([[-0.195, 0.69, z * 0.004], [-0.212, 0.685, z * 0.026], [-0.232, 0.65, z * 0.026]], 0.006, 12, 6), STEEL, 0.9);
  });
}

function discBrakes(add: Add): void {
  add(new THREE.BoxGeometry(0.05, 0.028, 0.022).rotateZ(-0.3).translate(-0.345, 0.372, -0.052));
  add(new THREE.BoxGeometry(0.028, 0.055, 0.022).rotateZ(0.2).translate(0.552, 0.405, -0.055));
}
