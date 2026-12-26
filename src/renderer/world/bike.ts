import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BikeId } from '../../shared/bikes';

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

/** One slice of a shaped tube: where it is, half its depth, half its width. */
type Slice = [x: number, y: number, z: number, depth: number, width: number];

/**
 * A tube whose section changes along its length. `square` above 2 flattens the section's sides, for
 * the cut-off aero shapes. `across` is the direction its width is measured in.
 */
function loft(slices: Slice[], square = 2, across: V = [0, 0, 1], steps = slices.length > 2 ? 22 : 1, sides = 18): THREE.BufferGeometry {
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

/* ---------- models ---------- */

type Bars = 'round' | 'flared' | 'aero' | 'v' | 'triathlon' | 'steel';
interface Model {
  bars: Bars;
  /** Half depth and half width of the seat post. */
  post: [number, number];
  postLow: V;
  /** Radius where each rim ends, front and rear; 0 is a solid disc. */
  rims: [number, number];
  /** On both tubes, on the down tube and behind the saddle, only behind the saddle, only on the down tube, or nowhere. */
  bottles: 'two' | 'one' | 'box' | 'down' | 'none';
  /** Half the width of the tyres. */
  tyre?: number;
  /** Bare metal rims, hubs and cassette side. */
  metal?: boolean;
  /** A front wheel with three wide blades instead of wire spokes. */
  blades?: boolean;
  /** Mudguards, a rack and bags. */
  luggage?: boolean;
  frame: (add: (g: THREE.BufferGeometry, dark?: boolean) => void) => void;
}

const REAR: V = [-0.41, WHEEL_R, 0];
const FRONT: V = [0.585, WHEEL_R, 0];
const both = (f: (side: number) => void) => { f(-1); f(1); };

const chainstays = (add: Parameters<Model['frame']>[0], depth: number, dark = false) => both((z) =>
  add(loft([[0.01, 0.272, z * 0.026, depth * 1.35, 0.011], [-0.14, 0.284, z * 0.041, depth, 0.0085], [REAR[0], REAR[1], z * 0.066, depth * 0.85, 0.0075]], 2.4), dark));
const fork = (add: Parameters<Model['frame']>[0], depth: number, width: number, dark = false) => {
  both((z) => add(loft([[0.45, 0.722, z * 0.01, depth * 1.25, 0.018], [0.468, 0.668, z * 0.037, depth * 1.15, width], [0.525, 0.5, z * 0.05, depth, width], [FRONT[0], FRONT[1] - 0.006, z * 0.056, depth * 0.62, width * 0.8]], 2.3), dark));
  add(loft([[0.452, 0.7, -0.04, 0.028, 0.017], [0.452, 0.713, 0, 0.032, 0.021], [0.452, 0.7, 0.04, 0.028, 0.017]], 2.2, [0, 1, 0]), dark);
};

const MODELS: Record<BikeId, Model> = {
  climber: {
    bars: 'round', post: [0.0155, 0.0115], postLow: [-0.158, 0.79, 0], rims: [0.276, 0.266], bottles: 'two',
    frame: (add) => {
      add(loft([[0.0, 0.27, 0, 0.03, 0.028], [-0.05, 0.44, 0, 0.018, 0.015], [-0.162, 0.805, 0, 0.018, 0.0135]]));
      add(loft([[0.0, 0.282, 0, 0.038, 0.034], [0.2, 0.488, 0, 0.034, 0.025], [0.432, 0.74, 0, 0.034, 0.022]], 2.4));
      add(loft([[-0.158, 0.785, 0, 0.015, 0.0115], [0.13, 0.808, 0, 0.0165, 0.015], [0.415, 0.822, 0, 0.026, 0.019]], 2.2));
      add(loft([[0.458, 0.694, 0, 0.032, 0.024], [0.44, 0.765, 0, 0.037, 0.0205], [0.41, 0.85, 0, 0.032, 0.022]])); // the nose reaches forward
      add(disc([0, 0.275, 0], 0.033, 0.085, 24));
      chainstays(add, 0.0115);
      both((z) => add(loft([[-0.118, 0.668, z * 0.008, 0.011, 0.007], [-0.185, 0.602, z * 0.034, 0.0095, 0.006], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0085, 0.006]], 2.2)));
      fork(add, 0.021, 0.0095);
    },
  },
  aero: {
    bars: 'aero', post: [0.0245, 0.0105], postLow: [-0.15, 0.78, 0], rims: [0.262, 0.252], bottles: 'two',
    frame: (add) => {
      add(loft([[0.004, 0.27, 0, 0.036, 0.03], [-0.04, 0.45, 0, 0.03, 0.013], [-0.095, 0.63, 0, 0.034, 0.0125], [-0.153, 0.81, 0, 0.028, 0.012]], 3));
      add(loft([[-0.005, 0.288, 0, 0.044, 0.036], [0.19, 0.497, 0, 0.044, 0.021], [0.425, 0.748, 0, 0.044, 0.019]], 3.2));
      add(loft([[-0.15, 0.797, 0, 0.017, 0.013], [0.13, 0.814, 0, 0.0175, 0.0155], [0.41, 0.823, 0, 0.026, 0.017]], 3));
      add(loft([[0.455, 0.692, 0, 0.037, 0.024], [0.435, 0.775, 0, 0.043, 0.0185], [0.41, 0.853, 0, 0.038, 0.0185]], 2.6));
      add(disc([0, 0.275, 0], 0.035, 0.085, 24));
      chainstays(add, 0.0145);
      both((z) => add(loft([[-0.09, 0.61, z * 0.008, 0.014, 0.008], [-0.165, 0.585, z * 0.036, 0.013, 0.0065], [-0.23, 0.527, z * 0.047, 0.0125, 0.006], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.01, 0.006]], 2.6)));
      fork(add, 0.027, 0.0085, true);
    },
  },
  open: {
    bars: 'aero', post: [0.023, 0.0115], postLow: [-0.148, 0.802, 0], rims: [0.27, 0.262], bottles: 'two',
    frame: (add) => {
      add(loft([[0.004, 0.27, 0, 0.036, 0.03], [-0.036, 0.42, 0, 0.029, 0.014], [-0.09, 0.6, 0, 0.026, 0.013], [-0.118, 0.688, 0, 0.022, 0.02]], 2.8));
      add(loft([[-0.002, 0.286, 0, 0.042, 0.036], [0.19, 0.495, 0, 0.042, 0.022], [0.427, 0.745, 0, 0.042, 0.019]], 3));
      // The top tube parts around the opening, runs into the stays and carries the saddle on its own arm.
      add(loft([[-0.03, 0.806, 0, 0.022, 0.02], [0.15, 0.815, 0, 0.0185, 0.0165], [0.41, 0.824, 0, 0.027, 0.0175]], 2.6));
      add(loft([[-0.02, 0.813, 0, 0.0145, 0.015], [-0.09, 0.812, 0, 0.0145, 0.014], [-0.15, 0.818, 0, 0.022, 0.0135]], 2.6));
      both((z) => add(loft([[-0.01, 0.8, z * 0.009, 0.016, 0.009], [-0.075, 0.765, z * 0.021, 0.0135, 0.0075], [-0.125, 0.69, z * 0.026, 0.0165, 0.008], [-0.2, 0.585, z * 0.041, 0.0125, 0.0065], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0095, 0.006]], 2.4)));
      add(loft([[0.456, 0.692, 0, 0.035, 0.024], [0.437, 0.77, 0, 0.041, 0.019], [0.41, 0.853, 0, 0.037, 0.0185]], 2.5));
      add(disc([0, 0.275, 0], 0.035, 0.085, 24));
      chainstays(add, 0.0135);
      fork(add, 0.025, 0.0088);
    },
  },
  vbar: {
    bars: 'v', post: [0.027, 0.0105], postLow: [-0.148, 0.77, 0], rims: [0.268, 0.254], bottles: 'two',
    frame: (add) => {
      // The seat tube is cut to follow the rear wheel.
      add(loft([[0.012, 0.27, 0, 0.04, 0.03], [-0.02, 0.43, 0, 0.036, 0.013], [-0.078, 0.61, 0, 0.044, 0.0125], [-0.15, 0.79, 0, 0.031, 0.012]], 3.2));
      add(loft([[-0.008, 0.292, 0, 0.05, 0.037], [0.185, 0.505, 0, 0.05, 0.0205], [0.425, 0.755, 0, 0.052, 0.0185]], 3.4));
      add(loft([[-0.148, 0.778, 0, 0.0185, 0.013], [0.13, 0.802, 0, 0.018, 0.015], [0.405, 0.824, 0, 0.025, 0.0165]], 3));
      add(loft([[0.457, 0.688, 0, 0.042, 0.023], [0.436, 0.775, 0, 0.05, 0.0175], [0.412, 0.848, 0, 0.044, 0.0175]], 2.8));
      add(loft([[0.487, 0.7, 0, 0.0145, 0.017], [0.468, 0.785, 0, 0.0145, 0.0165], [0.45, 0.862, 0, 0.0145, 0.017]], 2.6), true); // steerer in front of the frame
      add(disc([0, 0.275, 0], 0.036, 0.085, 24));
      chainstays(add, 0.0155);
      both((z) => add(loft([[-0.088, 0.635, z * 0.008, 0.015, 0.008], [-0.17, 0.595, z * 0.037, 0.0135, 0.0065], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0105, 0.006]], 2.6)));
      fork(add, 0.03, 0.0085, true);
    },
  },
  curved: {
    bars: 'aero', post: [0.0215, 0.011], postLow: [-0.153, 0.79, 0], rims: [0.272, 0.264], bottles: 'two',
    frame: (add) => {
      add(loft([[0.002, 0.27, 0, 0.034, 0.029], [-0.052, 0.46, 0, 0.024, 0.0145], [-0.1, 0.63, 0, 0.026, 0.0135], [-0.156, 0.812, 0, 0.025, 0.013]], 2.5));
      add(loft([[0.0, 0.284, 0, 0.041, 0.036], [0.205, 0.487, 0, 0.038, 0.024], [0.428, 0.738, 0, 0.042, 0.02]], 2.6));
      add(loft([[-0.152, 0.786, 0, 0.0165, 0.0125], [-0.02, 0.807, 0, 0.0155, 0.013], [0.2, 0.822, 0, 0.0185, 0.016], [0.41, 0.82, 0, 0.029, 0.0185]], 2.4));
      add(loft([[0.456, 0.694, 0, 0.034, 0.025], [0.432, 0.775, 0, 0.037, 0.02], [0.41, 0.85, 0, 0.034, 0.021]], 2.3));
      add(disc([0, 0.275, 0], 0.035, 0.085, 24));
      both((z) => {
        add(loft([[0.01, 0.272, z * 0.026, 0.018, 0.011], [-0.12, 0.27, z * 0.042, 0.0125, 0.0085], [-0.27, 0.312, z * 0.06, 0.0115, 0.0075], [REAR[0], REAR[1], z * 0.066, 0.011, 0.0075]], 2.3));
        add(loft([[-0.118, 0.688, z * 0.009, 0.014, 0.0075], [-0.158, 0.632, z * 0.036, 0.0135, 0.007], [-0.255, 0.555, z * 0.052, 0.0115, 0.0065], [-0.335, 0.45, z * 0.06, 0.0105, 0.006], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0095, 0.006]], 2.3));
        // The fork swells and bends on its way down.
        add(loft([[0.45, 0.722, z * 0.01, 0.028, 0.018], [0.476, 0.662, z * 0.04, 0.028, 0.0115], [0.49, 0.565, z * 0.055, 0.0235, 0.0095], [0.538, 0.455, z * 0.05, 0.0205, 0.0085], [FRONT[0], FRONT[1] - 0.006, z * 0.056, 0.0135, 0.0075]], 2.3));
      });
      add(loft([[0.452, 0.7, -0.042, 0.028, 0.017], [0.452, 0.713, 0, 0.032, 0.021], [0.452, 0.7, 0.042, 0.028, 0.017]], 2.2, [0, 1, 0]));
    },
  },
  triathlon: {
    bars: 'triathlon', post: [0.034, 0.0105], postLow: [-0.14, 0.76, 0], rims: [0.232, 0], bottles: 'box',
    frame: (add) => {
      add(loft([[0.026, 0.27, 0, 0.055, 0.031], [0.008, 0.4, 0, 0.058, 0.013], [-0.05, 0.6, 0, 0.066, 0.0125], [-0.14, 0.812, 0, 0.044, 0.012]], 3.6));
      add(loft([[-0.004, 0.302, 0, 0.066, 0.036], [0.175, 0.522, 0, 0.07, 0.0205], [0.418, 0.775, 0, 0.068, 0.018]], 3.8));
      add(loft([[-0.13, 0.812, 0, 0.022, 0.0135], [0.13, 0.828, 0, 0.023, 0.0155], [0.41, 0.835, 0, 0.034, 0.0165]], 3.4));
      add(loft([[0.452, 0.686, 0, 0.05, 0.0215], [0.43, 0.775, 0, 0.062, 0.0165], [0.408, 0.868, 0, 0.056, 0.0165]], 3));
      add(loft([[0.04, 0.866, 0, 0.012, 0.0165], [0.16, 0.876, 0, 0.024, 0.0185], [0.35, 0.884, 0, 0.026, 0.0185]], 4), true); // food box
      add(loft([[0.085, 0.36, 0, 0.034, 0.021], [0.16, 0.45, 0, 0.044, 0.021]], 3.6), true); // storage above the cranks
      add(disc([0, 0.275, 0], 0.037, 0.085, 24));
      chainstays(add, 0.019);
      both((z) => add(loft([[-0.08, 0.6, z * 0.008, 0.021, 0.008], [-0.165, 0.58, z * 0.036, 0.018, 0.0065], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0135, 0.006]], 3)));
      fork(add, 0.038, 0.0078);
    },
  },
  timetrial: {
    bars: 'triathlon', post: [0.03, 0.0105], postLow: [-0.145, 0.775, 0], rims: [0.245, 0.225], bottles: 'one',
    frame: (add) => {
      add(loft([[0.02, 0.27, 0, 0.048, 0.031], [-0.012, 0.42, 0, 0.044, 0.013], [-0.07, 0.6, 0, 0.05, 0.0125], [-0.147, 0.79, 0, 0.036, 0.012]], 3.2));
      add(loft([[-0.01, 0.294, 0, 0.054, 0.036], [0.21, 0.49, 0, 0.052, 0.0205], [0.335, 0.655, 0, 0.056, 0.0185], [0.42, 0.79, 0, 0.056, 0.0175]], 3.4)); // kinked behind the wheel
      add(loft([[-0.145, 0.772, 0, 0.019, 0.013], [0.12, 0.806, 0, 0.02, 0.0155], [0.405, 0.842, 0, 0.032, 0.0165]], 3));
      add(loft([[0.454, 0.69, 0, 0.044, 0.0215], [0.432, 0.775, 0, 0.054, 0.0165], [0.41, 0.864, 0, 0.048, 0.0165]], 2.8));
      add(loft([[0.19, 0.85, 0, 0.013, 0.0165], [0.36, 0.873, 0, 0.026, 0.0175]], 4), true); // food box
      add(disc([0, 0.275, 0], 0.036, 0.085, 24));
      chainstays(add, 0.0165);
      both((z) => add(loft([[-0.082, 0.592, z * 0.008, 0.018, 0.008], [-0.19, 0.556, z * 0.039, 0.0155, 0.0065], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.012, 0.006]], 2.8)));
      fork(add, 0.034, 0.008, true);
    },
  },
  steel: {
    bars: 'steel', post: [0.0136, 0.0136], postLow: [-0.165, 0.83, 0], rims: [0.305, 0.305], bottles: 'two', metal: true,
    frame: (add) => {
      const seat: V = [-0.17, 0.842, 0];
      add(tube([0, 0.275, 0], seat, 0.0145));
      add(tube([0, 0.275, 0], [0.445, 0.71, 0], 0.0165, 0.016));
      add(tube([-0.168, 0.832, 0], [0.412, 0.832, 0], 0.014));
      add(tube([0.452, 0.69, 0], [0.408, 0.856, 0], 0.0185));
      // Lugs at every joint.
      add(tube([-0.156, 0.797, 0], [-0.173, 0.852, 0], 0.0168), true);
      add(tube([0.02, 0.2945, 0], [0.065, 0.3385, 0], 0.0215, 0.0175), true);
      add(tube([0.405, 0.671, 0], [0.446, 0.711, 0], 0.0178, 0.0195), true);
      add(tube([0.365, 0.832, 0], [0.412, 0.832, 0], 0.0155, 0.0175), true);
      for (const y of [[0.452, 0.69], [0.412, 0.841]] as const) add(tube([y[0], y[1], 0], [y[0] - 0.005, y[1] + 0.018, 0], 0.021), true);
      add(disc([0, 0.275, 0], 0.0215, 0.076, 24));
      both((z) => {
        add(tube([-0.012, 0.277, z * 0.026], [REAR[0], REAR[1], z * 0.063], 0.0105, 0.0065));
        add(tube([-0.166, 0.826, z * 0.013], [REAR[0], REAR[1], z * 0.063], 0.0075, 0.0065));
        // Straight blades that sweep forward at the tip.
        add(loft([[0.455, 0.69, z * 0.03, 0.0125, 0.009], [0.488, 0.565, z * 0.042, 0.0125, 0.0085], [0.535, 0.41, z * 0.05, 0.0085, 0.007], [FRONT[0], FRONT[1], z * 0.053, 0.0055, 0.0055]]));
      });
      add(loft([[0.454, 0.685, -0.034, 0.014, 0.011], [0.454, 0.692, 0, 0.018, 0.013], [0.454, 0.685, 0.034, 0.014, 0.011]], 2, [0, 1, 0]), true);
    },
  },
  beam: {
    bars: 'triathlon', post: [0.031, 0.0105], postLow: [-0.16, 0.822, 0], rims: [0.24, 0], bottles: 'box',
    frame: (add) => {
      // One arm runs back from the head tube and carries the saddle. Nothing joins it to the cranks.
      add(loft([[0.43, 0.78, 0, 0.058, 0.017], [0.25, 0.795, 0, 0.042, 0.017], [0.02, 0.832, 0, 0.031, 0.0155], [-0.19, 0.85, 0, 0.029, 0.013]], 3.2));
      add(loft([[-0.03, 0.29, 0, 0.055, 0.036], [0.1, 0.4, 0, 0.078, 0.027], [0.27, 0.6, 0, 0.082, 0.021], [0.43, 0.765, 0, 0.066, 0.0175]], 3.6));
      add(loft([[0.454, 0.688, 0, 0.046, 0.0215], [0.43, 0.775, 0, 0.058, 0.0165], [0.408, 0.866, 0, 0.05, 0.0165]], 3));
      add(loft([[0.1, 0.858, 0, 0.012, 0.0165], [0.2, 0.868, 0, 0.027, 0.018], [0.36, 0.878, 0, 0.03, 0.018]], 4), true); // food box
      add(disc([0, 0.275, 0], 0.038, 0.085, 24));
      chainstays(add, 0.026);
      fork(add, 0.036, 0.008, true);
    },
  },
  gravel: {
    bars: 'flared', post: [0.0136, 0.0136], postLow: [-0.155, 0.75, 0], rims: [0.285, 0.285], bottles: 'two', tyre: 0.0215,
    frame: (add) => {
      add(loft([[0.0, 0.27, 0, 0.03, 0.028], [-0.05, 0.44, 0, 0.018, 0.0155], [-0.158, 0.765, 0, 0.019, 0.0165]]));
      add(loft([[0.0, 0.282, 0, 0.038, 0.034], [0.2, 0.488, 0, 0.036, 0.027], [0.432, 0.748, 0, 0.036, 0.023]], 2.4));
      add(loft([[-0.153, 0.742, 0, 0.0155, 0.013], [0.13, 0.785, 0, 0.0175, 0.017], [0.412, 0.822, 0, 0.026, 0.02]], 2.3));
      add(loft([[0.456, 0.705, 0, 0.031, 0.024], [0.44, 0.765, 0, 0.035, 0.0215], [0.41, 0.85, 0, 0.031, 0.022]]));
      add(loft([[0.17, 0.813, 0, 0.012, 0.018], [0.25, 0.838, 0, 0.026, 0.022], [0.37, 0.846, 0, 0.026, 0.022]], 3), true); // bag on the top tube
      add(disc([0, 0.275, 0], 0.033, 0.085, 24));
      chainstays(add, 0.0125);
      both((z) => add(loft([[-0.105, 0.625, z * 0.008, 0.012, 0.008], [-0.18, 0.575, z * 0.042, 0.0105, 0.0065], [REAR[0], REAR[1] + 0.004, z * 0.068, 0.0095, 0.0065]], 2.2)));
      fork(add, 0.022, 0.011, true);
    },
  },
  arch: {
    bars: 'triathlon', post: [0.032, 0.0105], postLow: [-0.15, 0.8, 0], rims: [0.225, 0.225], bottles: 'box',
    frame: (add) => {
      // The top of the frame does all the work and turns down to the cranks. There is no down tube and no seat stay.
      add(loft([[0.436, 0.79, 0, 0.074, 0.0175], [0.24, 0.79, 0, 0.056, 0.021], [0.02, 0.772, 0, 0.06, 0.0175], [-0.06, 0.66, 0, 0.066, 0.014], [-0.045, 0.47, 0, 0.058, 0.0145], [0.0, 0.27, 0, 0.046, 0.031]], 3.4));
      add(loft([[-0.04, 0.76, 0, 0.05, 0.0135], [-0.15, 0.815, 0, 0.036, 0.012]], 3.2));
      add(loft([[0.456, 0.688, 0, 0.044, 0.0215], [0.43, 0.775, 0, 0.056, 0.0165], [0.408, 0.866, 0, 0.05, 0.0165]], 3));
      add(loft([[0.02, 0.848, 0, 0.01, 0.0175], [0.14, 0.862, 0, 0.03, 0.022], [0.36, 0.872, 0, 0.03, 0.02]], 4), true); // drink tank
      add(disc([0, 0.275, 0], 0.038, 0.085, 24));
      chainstays(add, 0.024);
      fork(add, 0.037, 0.008);
    },
  },
  compact: {
    bars: 'round', post: [0.0185, 0.0105], postLow: [-0.138, 0.69, 0], rims: [0.298, 0.292], bottles: 'two',
    frame: (add) => {
      add(loft([[0.0, 0.27, 0, 0.032, 0.028], [-0.048, 0.44, 0, 0.022, 0.0145], [-0.142, 0.715, 0, 0.0215, 0.013]], 2.6));
      add(loft([[0.0, 0.284, 0, 0.041, 0.035], [0.2, 0.49, 0, 0.038, 0.026], [0.43, 0.738, 0, 0.037, 0.022]], 2.8));
      add(loft([[-0.135, 0.697, 0, 0.0135, 0.0115], [0.13, 0.752, 0, 0.016, 0.0145], [0.415, 0.81, 0, 0.026, 0.019]], 2.4));
      add(loft([[0.457, 0.694, 0, 0.032, 0.0235], [0.44, 0.76, 0, 0.036, 0.02], [0.412, 0.842, 0, 0.032, 0.0215]], 2.2));
      add(disc([0, 0.275, 0], 0.033, 0.085, 24));
      chainstays(add, 0.012);
      both((z) => add(loft([[-0.1, 0.6, z * 0.008, 0.011, 0.007], [-0.175, 0.545, z * 0.035, 0.0095, 0.0055], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0085, 0.0055]], 2.2)));
      fork(add, 0.02, 0.009, true);
    },
  },
  spokes: {
    bars: 'triathlon', post: [0.029, 0.0105], postLow: [-0.148, 0.79, 0], rims: [0.262, 0], bottles: 'down', blades: true,
    frame: (add) => {
      add(loft([[0.018, 0.27, 0, 0.044, 0.031], [-0.02, 0.44, 0, 0.042, 0.013], [-0.082, 0.62, 0, 0.05, 0.0125], [-0.152, 0.822, 0, 0.034, 0.012]], 3));
      add(loft([[-0.008, 0.292, 0, 0.05, 0.036], [0.19, 0.498, 0, 0.05, 0.0205], [0.42, 0.76, 0, 0.056, 0.018]], 3.2));
      add(loft([[-0.148, 0.806, 0, 0.0195, 0.013], [-0.01, 0.829, 0, 0.0175, 0.013], [0.2, 0.837, 0, 0.0205, 0.0155], [0.408, 0.838, 0, 0.032, 0.0165]], 2.8));
      add(loft([[0.454, 0.69, 0, 0.042, 0.0215], [0.432, 0.775, 0, 0.052, 0.0165], [0.409, 0.866, 0, 0.047, 0.0165]], 2.8));
      add(disc([0, 0.275, 0], 0.036, 0.085, 24));
      chainstays(add, 0.017);
      both((z) => {
        add(loft([[-0.092, 0.62, z * 0.008, 0.019, 0.008], [-0.17, 0.585, z * 0.038, 0.0165, 0.0065], [-0.3, 0.485, z * 0.056, 0.013, 0.006], [REAR[0], REAR[1] + 0.004, z * 0.066, 0.0115, 0.006]], 2.6));
        add(loft([[0.45, 0.722, z * 0.01, 0.036, 0.018], [0.476, 0.662, z * 0.04, 0.037, 0.0095], [0.497, 0.56, z * 0.053, 0.033, 0.0085], [0.545, 0.45, z * 0.05, 0.028, 0.008], [FRONT[0], FRONT[1] - 0.006, z * 0.056, 0.0175, 0.007]], 2.3));
      });
      add(loft([[0.452, 0.7, -0.042, 0.032, 0.017], [0.452, 0.713, 0, 0.036, 0.021], [0.452, 0.7, 0.042, 0.032, 0.017]], 2.2, [0, 1, 0]));
    },
  },
  boom: {
    bars: 'round', post: [0.0165, 0.0135], postLow: [-0.152, 0.77, 0], rims: [0.29, 0.29], bottles: 'none',
    frame: (add) => {
      // A Y on its side: a deep spine from the head tube to the cranks, and an arm to the saddle.
      add(loft([[0.436, 0.772, 0, 0.054, 0.021], [0.3, 0.665, 0, 0.066, 0.0265], [0.13, 0.475, 0, 0.056, 0.0265], [0.0, 0.29, 0, 0.044, 0.034]], 2.6));
      add(loft([[0.33, 0.705, 0, 0.05, 0.023], [0.16, 0.725, 0, 0.041, 0.022], [-0.03, 0.765, 0, 0.032, 0.0185], [-0.155, 0.795, 0, 0.029, 0.0185]], 2.5));
      add(loft([[0.456, 0.694, 0, 0.032, 0.0235], [0.438, 0.77, 0, 0.038, 0.021], [0.41, 0.85, 0, 0.032, 0.0215]]));
      add(disc([0, 0.275, 0], 0.036, 0.085, 24));
      both((z) => {
        add(loft([[0.03, 0.3, z * 0.024, 0.03, 0.013], [-0.14, 0.315, z * 0.042, 0.019, 0.0095], [REAR[0], REAR[1], z * 0.066, 0.013, 0.008]], 2.4));
        add(loft([[0.45, 0.722, z * 0.01, 0.024, 0.017], [0.47, 0.66, z * 0.037, 0.02, 0.0105], [0.535, 0.47, z * 0.049, 0.0155, 0.0095], [FRONT[0], FRONT[1], z * 0.055, 0.0105, 0.0075]]), true);
      });
      add(loft([[0.452, 0.7, -0.038, 0.024, 0.016], [0.452, 0.713, 0, 0.028, 0.02], [0.452, 0.7, 0.038, 0.024, 0.016]], 2.2, [0, 1, 0]), true);
    },
  },
  wide: {
    bars: 'triathlon', post: [0.027, 0.0105], postLow: [-0.15, 0.79, 0], rims: [0.232, 0], bottles: 'none',
    frame: (add) => {
      add(loft([[0.012, 0.27, 0, 0.038, 0.031], [-0.025, 0.44, 0, 0.034, 0.0125], [-0.085, 0.62, 0, 0.042, 0.012], [-0.152, 0.822, 0, 0.031, 0.0115]], 3));
      add(loft([[-0.005, 0.29, 0, 0.047, 0.036], [0.19, 0.497, 0, 0.047, 0.019], [0.422, 0.762, 0, 0.052, 0.017]], 3.2));
      add(loft([[-0.15, 0.808, 0, 0.0165, 0.012], [0.13, 0.829, 0, 0.018, 0.014], [0.41, 0.838, 0, 0.03, 0.0155]], 3));
      add(loft([[0.45, 0.705, 0, 0.042, 0.0185], [0.43, 0.78, 0, 0.052, 0.0155], [0.409, 0.866, 0, 0.046, 0.0155]], 2.8));
      add(disc([0, 0.275, 0], 0.036, 0.085, 24));
      chainstays(add, 0.016);
      both((z) => {
        // Fork legs and stays stand far out from the wheels, in line with the rider's legs.
        add(loft([[0.44, 0.768, z * 0.008, 0.032, 0.012], [0.462, 0.748, z * 0.07, 0.03, 0.008], [0.485, 0.665, z * 0.104, 0.032, 0.0058], [0.532, 0.49, z * 0.1, 0.03, 0.0055], [FRONT[0], FRONT[1] - 0.006, z * 0.074, 0.019, 0.006]], 2.3));
        add(loft([[-0.125, 0.742, z * 0.006, 0.02, 0.009], [-0.165, 0.735, z * 0.062, 0.02, 0.0065], [-0.215, 0.665, z * 0.1, 0.023, 0.0052], [-0.325, 0.49, z * 0.098, 0.0205, 0.005], [REAR[0], REAR[1] + 0.004, z * 0.074, 0.0135, 0.006]], 2.4));
      });
    },
  },
  touring: {
    bars: 'steel', post: [0.0136, 0.0136], postLow: [-0.165, 0.81, 0], rims: [0.298, 0.298], bottles: 'two', metal: true, tyre: 0.018, luggage: true,
    frame: (add) => {
      add(tube([0, 0.275, 0], [-0.166, 0.827, 0], 0.0155));
      add(tube([0, 0.275, 0], [0.442, 0.718, 0], 0.0185, 0.0175));
      add(tube([-0.16, 0.808, 0], [0.412, 0.829, 0], 0.0155));
      add(tube([0.45, 0.702, 0], [0.408, 0.856, 0], 0.0195));
      add(disc([0, 0.275, 0], 0.0225, 0.076, 24));
      both((z) => {
        add(tube([-0.012, 0.277, z * 0.028], [REAR[0], REAR[1], z * 0.066], 0.011, 0.0075));
        add(tube([-0.158, 0.797, z * 0.014], [REAR[0], REAR[1], z * 0.066], 0.0085, 0.0075));
        add(loft([[0.452, 0.705, z * 0.032, 0.0135, 0.0095], [0.486, 0.575, z * 0.045, 0.0135, 0.009], [0.533, 0.42, z * 0.053, 0.0095, 0.0075], [FRONT[0], FRONT[1], z * 0.056, 0.0065, 0.0065]]));
      });
      add(loft([[0.452, 0.7, -0.036, 0.014, 0.012], [0.452, 0.71, 0, 0.018, 0.014], [0.452, 0.7, 0.036, 0.014, 0.012]], 2, [0, 1, 0]));
    },
  },
};

/** `rim` is the radius where the rim ends and the spokes begin; 0 makes a solid disc wheel. */
function wheel(rim: number, { metal: metalRim = false, tyre = 0.0135 }: Model, blades = false): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.TorusGeometry(WHEEL_R - tyre, tyre, 10, 56), RUBBER));
  if (tyre > 0.015) parts.push(paint(new THREE.TorusGeometry(WHEEL_R - tyre * 1.32, tyre * 0.86, 10, 56), 0xa87b4d)); // tan sidewalls
  const edge = WHEEL_R - tyre * 0.963; // where the rim meets the tyre
  const lathe = (profile: [number, number][]) => new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), 56).rotateX(Math.PI / 2);
  const color = metalRim ? 0xaeb3b8 : BLACK;
  if (rim) {
    // The rim, turned as a profile around the axle.
    const deep = edge - rim;
    const half: [number, number][] = [[rim, 0], [rim + deep * 0.08, 0.0065], [rim + deep * 0.42, 0.0125], [rim + deep * 0.85, 0.012], [edge, 0.0095]];
    parts.push(paint(lathe([...half, ...half.map(([r, z]): [number, number] => [r, -z]).reverse()]), color, metalRim ? 0.9 : 0));
    for (let i = 0; i < 3 && blades; i++) {
      const a = (i / 3) * Math.PI * 2;
      const at = (r: number, turn: number): [number, number] => [Math.cos(a + turn) * r, Math.sin(a + turn) * r];
      parts.push(paint(loft([[...at(0.01, 0), 0, 0.034, 0.02], [...at(0.12, 0.04), 0, 0.034, 0.0125], [...at(0.22, 0.08), 0, 0.04, 0.0115], [...at(rim + 0.012, 0.12), 0, 0.066, 0.0115]], 2.2), BLACK));
    }
    for (let i = 0; i < 24 && !blades; i++) {
      const a = (i / 24) * Math.PI * 2;
      const side = i % 2 ? 1 : -1;
      const lean = a + (i % 4 < 2 ? 0.35 : -0.35);
      parts.push(paint(tube([Math.cos(lean) * 0.02, Math.sin(lean) * 0.02, side * 0.03], [Math.cos(a) * (rim + 0.003), Math.sin(a) * (rim + 0.003), 0], 0.0011, 0.0011, 1, 4), 0x50545a, 0.6));
    }
  } else {
    for (const z of [-1, 1]) parts.push(paint(lathe([[0.012, z * 0.026], [0.09, z * 0.021], [0.24, z * 0.0145], [0.3, z * 0.0125], [0.326, z * 0.0095]]), 0x1b1d20));
  }
  if (!metalRim && edge > 0.325) { // decal
    const low = Math.max(rim + 0.016, 0.268);
    for (let i = 0; i < 6; i++) {
      if (i % 3 === 2) continue;
      for (const z of [-0.0142, 0.0142]) {
        parts.push(paint(new THREE.RingGeometry(low, Math.min(0.312, low + 0.02), 10, 1, (i / 6) * Math.PI * 2, 0.5).rotateY(z < 0 ? Math.PI : 0).translate(0, 0, z), 0xd8dadc));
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

function frame(model: Model): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  model.frame((g, dark) => parts.push(paint(g, dark ? 0x15171a : 0xffffff)));
  return mergeGeometries(parts);
}

type Add = (g: THREE.BufferGeometry, color?: number, metal?: number) => void;

function handlebars(kind: Bars, add: Add): void {
  const steel = kind === 'steel';
  const tape = steel ? 0xe9e6de : 0x202226;
  const flare = kind === 'flared' ? 0.045 : 0;
  const cable = (z: number) => add(curve([[0.6, 0.925, z * 0.2], [0.645, 0.86, z * 0.11], [0.6, 0.785, z * 0.035], [0.47, 0.755, z * 0.02]], 0.0024, 20, 5));
  if (kind === 'triathlon') {
    add(loft([[0.405, 0.868, 0, 0.04, 0.017], [0.43, 0.893, 0, 0.034, 0.018], [0.49, 0.9, 0, 0.022, 0.02]], 2.8), CARBON);
    add(loft([[0.52, 0.93, -0.19, 0.017, 0.009], [0.495, 0.903, -0.1, 0.023, 0.0085], [0.488, 0.9, 0, 0.026, 0.011], [0.495, 0.903, 0.1, 0.023, 0.0085], [0.52, 0.93, 0.19, 0.017, 0.009]], 2.4, [0, 1, 0], 28), CARBON);
    both((z) => {
      // Grips on the base bar, where the hands are, then pads and extensions for the tuck.
      add(curve([[0.51, 0.922, z * 0.185], [0.545, 0.93, z * 0.204], [0.6, 0.945, z * 0.205], [0.648, 0.972, z * 0.204]], 0.0185, 18, 12), 0x191a1c);
      add(ball([0.648, 0.972, z * 0.204], 0.0185, [1, 1, 0.9]), 0x191a1c);
      add(curve([[0.65, 0.962, z * 0.206], [0.668, 0.925, z * 0.21], [0.65, 0.87, z * 0.214]], 0.0058, 12, 6), 0x2b2e33, 0.4);
      add(tube([0.485, 0.905, z * 0.07], [0.475, 0.973, z * 0.078], 0.011), CARBON);
      add(loft([[0.42, 0.982, z * 0.09, 0.042, 0.0085], [0.52, 0.984, z * 0.085, 0.038, 0.0085]], 3, [0, 1, 0]), 0x26282c);
      add(curve([[0.44, 0.955, z * 0.066], [0.6, 0.957, z * 0.06], [0.725, 0.968, z * 0.052], [0.777, 1.005, z * 0.048], [0.793, 1.098, z * 0.046]], 0.0118, 30, 10), 0x1a1c1f);
      add(ball([0.793, 1.098, z * 0.046], 0.0135), 0x2b2e33);
    });
    add(tube([0.46, 0.99, 0], [0.62, 0.995, 0], 0.034, 0.034, 1, 20), 0xe9ecee); // bottle between the arms
    add(tube([0.62, 0.995, 0], [0.655, 0.997, 0], 0.03, 0.013, 1, 16), 0x202327);
    add(new THREE.BoxGeometry(0.052, 0.01, 0.036).rotateZ(0.25).translate(0.72, 1.0, 0), 0x0b0c0e);
    return;
  }
  if (steel) {
    add(tube([0.408, 0.845, 0], [0.392, 0.905, 0], 0.0112), STEEL, 0.9);
    add(tube([0.39, 0.897, 0], [0.49, 0.907, 0], 0.0125, 0.0125), STEEL, 0.9);
  } else if (kind === 'v') {
    add(loft([[0.45, 0.858, 0, 0.03, 0.017], [0.44, 0.89, 0, 0.03, 0.018]], 2.4), CARBON);
    both((z) => add(loft([[0.435, 0.887, z * 0.006, 0.0165, 0.0125], [0.465, 0.9, z * 0.042, 0.0145, 0.0105], [0.492, 0.908, z * 0.098, 0.018, 0.0085]], 2.4, [0, 1, 0], 16), CARBON));
  } else if (kind === 'aero') {
    add(tube([0.41, 0.848, 0], [0.402, 0.88, 0], 0.024, 0.023, 0.8), CARBON);
    add(loft([[0.392, 0.888, 0, 0.0135, 0.02], [0.44, 0.899, 0, 0.0125, 0.0195], [0.492, 0.906, 0, 0.01, 0.026]], 3), CARBON);
  } else {
    add(tube([0.41, 0.845, 0], [0.4, 0.888, 0], 0.019), CARBON);
    add(tube([0.402, 0.882, 0], [0.487, 0.905, 0], 0.018, 0.017), CARBON);
  }
  if (kind === 'aero' || kind === 'v') {
    add(loft([[0.5, 0.91, -0.198, 0.015, 0.0125], [0.488, 0.91, -0.12, 0.023, 0.0075], [0.49, 0.907, 0, 0.022, kind === 'v' ? 0.0075 : 0.0105], [0.488, 0.91, 0.12, 0.023, 0.0075], [0.5, 0.91, 0.198, 0.015, 0.0125]], 2.4, [0, 1, 0], 30), CARBON);
  } else {
    both((z) => add(tube([0.49, 0.907, 0], [0.488, 0.909, z * 0.17], steel ? 0.0132 : 0.0155, 0.0135), steel ? STEEL : CARBON, steel ? 0.9 : 0));
  }
  both((z) => {
    add(curve([
      [0.488, 0.909, z * 0.165], [0.492, 0.909, z * 0.195], [0.53, 0.911, z * 0.206], [0.572, 0.897, z * 0.208],
      [0.592, 0.85, z * (0.211 + flare * 0.4)], [0.566, 0.802, z * (0.215 + flare * 0.8)], [0.515, 0.788, z * (0.218 + flare)], [0.462, 0.785, z * (0.219 + flare * 1.1)],
    ], 0.0158, 40, 10), tape);
    // Brake hood and lever.
    add(curve([[0.535, 0.914, z * 0.206], [0.585, 0.928, z * 0.206], [0.622, 0.944, z * 0.205], [0.634, 0.972, z * 0.204]], 0.0185, 16, 12), steel ? 0x3a2f28 : 0x191a1c);
    add(ball([0.634, 0.972, z * 0.204], 0.0185, [1, 1, 0.9]), steel ? 0x3a2f28 : 0x191a1c);
    add(curve([[0.628, 0.945, z * 0.208], [0.642, 0.9, z * (0.212 + flare * 0.15)], [0.634, 0.835, z * (0.218 + flare * 0.5)], [0.612, 0.8, z * (0.222 + flare * 0.8)]], 0.0062, 16, 6), steel ? STEEL : 0x2b2e33, steel ? 0.9 : 0.4);
    if (kind === 'round' || kind === 'flared' || steel) cable(z);
  });
  add(new THREE.BoxGeometry(0.052, 0.012, 0.036).rotateZ(0.22).translate(0.545, 0.93, 0), 0x0b0c0e); // head unit
  add(new THREE.BoxGeometry(0.04, 0.002, 0.028).rotateZ(0.22).translate(0.543, 0.937, 0), 0x7fa0b0);
}

/** Mudguards, a rear rack and three bags. */
function luggage(add: Add): void {
  const guard = (x: number, from: number, to: number) =>
    add(new THREE.CylinderGeometry(0.356, 0.356, 0.046, 40, 1, true, from + Math.PI / 2, to - from).rotateX(Math.PI / 2).translate(x, WHEEL_R, 0), 0x1b1d20);
  guard(REAR[0], 0.02, 3.3);
  guard(FRONT[0], 0.95, 3.55);
  const bag = (at: V, size: V, lean = 0) => add(loft([[0, -size[1], 0, size[0] * 0.86, size[2] * 0.8], [0, -size[1] * 0.8, 0, size[0], size[2]], [0, size[1] * 0.75, 0, size[0] * 0.95, size[2]], [0, size[1], 0, size[0] * 0.85, size[2] * 0.6]], 4.5)
    .rotateZ(lean).translate(...at), 0x3d4a35);
  both((z) => {
    add(tube([-0.6, 0.716, z * 0.055], [-0.215, 0.716, z * 0.05], 0.005), 0x202327);
    add(tube([REAR[0], REAR[1] + 0.02, z * 0.075], [-0.49, 0.716, z * 0.057], 0.0045), 0x202327);
    add(tube([REAR[0], REAR[1] + 0.02, z * 0.075], [-0.36, 0.716, z * 0.057], 0.0045), 0x202327);
    bag([-0.505, 0.545, z * 0.125], [0.135, 0.165, 0.055]);
    add(new THREE.BoxGeometry(0.02, 0.3, 0.004).translate(-0.505, 0.555, z * 0.183), 0xc9b27a);
  });
  for (const x of [-0.56, -0.44, -0.32]) add(tube([x, 0.716, -0.055], [x, 0.716, 0.055], 0.004), 0x202327);
  bag([0.6, 0.845, 0], [0.07, 0.075, 0.125]);
}

function fittings(model: Model): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add: Add = (g, color = BLACK, metal = 0) => parts.push(paint(g, color, metal));
  const steel = model.bars === 'steel';
  // Seat post and saddle.
  const [depth, width] = model.post;
  add(loft([[...model.postLow, depth, width], [-0.207, 0.945, 0, depth * 0.9, width]], depth > 0.02 ? 3 : 2), steel ? STEEL : CARBON, steel ? 0.9 : 0);
  add(new THREE.BoxGeometry(0.045, 0.018, 0.03).translate(-0.21, 0.945, 0));
  for (const z of [-0.019, 0.019]) add(curve([[-0.3, 0.972, z], [-0.25, 0.948, z], [-0.17, 0.948, z], [-0.1, 0.965, z * 0.6]], 0.0035, 12, 6), STEEL, 0.9);
  const saddle = new THREE.SphereGeometry(1, 28, 14);
  const p = saddle.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const t = (x + 1) / 2; // 0 at the back, 1 at the nose
    const wide = 0.017 + 0.054 * Math.pow(1 - THREE.MathUtils.smoothstep(t, 0.08, 0.72), 1.2);
    const y = p.getY(i);
    p.setXYZ(i, -0.215 + x * 0.131, 0.969 + (y > 0 ? y * 0.017 : y * 0.012) + 0.007 * (1 - t) ** 3, p.getZ(i) * wide / Math.max(0.35, Math.sqrt(1 - x * x * 0.8)));
  }
  saddle.computeVertexNormals();
  add(saddle, steel ? 0x5a3a24 : 0x101113);
  handlebars(model.bars, add);
  // Bottles.
  const bottle = (a: V, b: V, c: number) => {
    const at = (t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, 0];
    add(tube(at(0), at(0.78), 0.0365, 0.0365, 1, 20), c);
    add(tube(at(0.78), at(0.88), 0.0365, 0.026, 1, 20), 0x202327);
    add(tube(at(0.88), at(1), 0.013, 0.011), 0x202327);
    for (const z of [-0.035, 0.035]) add(tube([at(0.05)[0], at(0.05)[1], z], [at(0.5)[0], at(0.5)[1], z * 1.08], 0.004), CARBON);
  };
  const { bottles } = model;
  if (bottles === 'one' || bottles === 'two' || bottles === 'down') bottle([0.107, 0.47, 0], [0.237, 0.61, 0], 0xe9ecee);
  if (bottles === 'two') {
    bottle([-0.035 + (depth > 0.02 ? 0.014 : 0), 0.395, 0], [-0.012 + (depth > 0.02 ? 0.014 : 0), 0.415, 0], 0x15171a);
    bottle([-0.024 + (depth > 0.02 ? 0.016 : 0), 0.436, 0], [-0.052 + (depth > 0.02 ? 0.016 : 0), 0.605, 0], 0xd9dde0);
  } else if (bottles === 'one' || bottles === 'box') {
    add(curve([[-0.285, 0.955, 0], [-0.31, 0.93, 0], [-0.318, 0.96, 0]], 0.009, 10, 8), CARBON);
    bottle([-0.315, 0.9, 0], [-0.375, 1.05, 0], 0xd9dde0); // behind the saddle
  }
  if (model.luggage) luggage(add);
  // Cassette, derailleur and chain.
  for (let i = 0; i < 9; i++) add(disc([-0.41, WHEEL_R, 0.024 + i * 0.0036], 0.058 - i * 0.0042, 0.0018, 26), 0x8e949a, 0.9);
  add(curve([[-0.41, WHEEL_R - 0.01, 0.07], [-0.425, 0.285, 0.076], [-0.4, 0.25, 0.066]], 0.011, 10, 8), steel ? STEEL : CARBON, steel ? 0.9 : 0);
  add(tube([-0.4, 0.262, 0.05], [-0.362, 0.185, 0.05], 0.009, 0.009, 0.5), steel ? STEEL : CARBON, steel ? 0.9 : 0);
  for (const q of [[-0.398, 0.258], [-0.364, 0.188]] as const) add(disc([q[0], q[1], 0.044], 0.021, 0.005, 14), 0x2a2d31);
  add(tube([-0.405, WHEEL_R + 0.04, 0.042], [-0.01, 0.377, 0.042], 0.0032, 0.0032, 1, 5), 0x6d7277, 0.9);
  add(tube([-0.362, 0.168, 0.042], [0.01, 0.174, 0.042], 0.0032, 0.0032, 1, 5), 0x6d7277, 0.9);
  // Brakes and a rear light.
  if (steel) {
    both((z) => {
      add(curve([[0.475, 0.705, z * 0.004], [0.492, 0.7, z * 0.026], [0.497, 0.662, z * 0.026]], 0.006, 12, 6), STEEL, 0.9);
      add(curve([[-0.195, 0.69, z * 0.004], [-0.212, 0.685, z * 0.026], [-0.232, 0.65, z * 0.026]], 0.006, 12, 6), STEEL, 0.9);
    });
  } else {
    add(new THREE.BoxGeometry(0.05, 0.028, 0.022).rotateZ(-0.3).translate(-0.345, 0.372, -0.052));
    add(new THREE.BoxGeometry(0.028, 0.055, 0.022).rotateZ(0.2).translate(0.552, 0.405, -0.055));
  }
  add(new THREE.BoxGeometry(0.018, 0.045, 0.024).rotateZ(0.3).translate(-0.193 - depth, 0.878, 0), 0xc2151b);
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

export const hasAeroBars = (id: BikeId) => MODELS[id].bars === 'triathlon';

export interface BikeGeometry { frame: THREE.BufferGeometry; fittings: THREE.BufferGeometry; wheels: [front: THREE.BufferGeometry, rear: THREE.BufferGeometry]; cranks: THREE.BufferGeometry; pedal: THREE.BufferGeometry }

const made = new Map<BikeId, BikeGeometry>();
let turning: Pick<BikeGeometry, 'cranks' | 'pedal'> | null = null;

/** Built once per model, then shared by every rider on one. */
export function bikeGeometry(id: BikeId): BikeGeometry {
  const have = made.get(id);
  if (have) return have;
  const model = MODELS[id];
  turning ??= { cranks: cranks(), pedal: pedal() };
  const g: BikeGeometry = { frame: frame(model), fittings: fittings(model), wheels: [wheel(model.rims[0], model, model.blades), wheel(model.rims[1], model)], ...turning };
  made.set(id, g);
  return g;
}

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
