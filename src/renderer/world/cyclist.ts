import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A low-poly rider and bike facing +X, with legs that turn the pedals. */

const HIP = new THREE.Vector2(-0.22, 1.0);
const CRANK = new THREE.Vector2(0.0, 0.29);
const CRANK_R = 0.17;
const THIGH = 0.43;
const SHIN = 0.45;
const WHEEL_R = 0.34;
const WHEELS = [-0.5, 0.52];

export interface CyclistLook { jersey: number; ghost?: boolean; shadows?: boolean }

function tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, r2 = r): THREE.BufferGeometry {
  const a = new THREE.Vector3(ax, ay, az);
  const b = new THREE.Vector3(bx, by, bz);
  const g = new THREE.CylinderGeometry(r2, r, a.distanceTo(b), 6);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  return g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
}

function paint(g: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g.index ? g.toNonIndexed() : g;
}

const SKIN = 0xd9a07a;
const SHORTS = 0x1d2530;

const wheelGeometry = (() => {
  const parts = [paint(new THREE.TorusGeometry(WHEEL_R - 0.02, 0.022, 6, 22), 0x15181c)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI;
    const c = Math.cos(a) * (WHEEL_R - 0.03);
    const s = Math.sin(a) * (WHEEL_R - 0.03);
    parts.push(paint(tube(-c, -s, 0, c, s, 0, 0.007), 0x9aa4ad));
  }
  return mergeGeometries(parts);
})();
const thighGeometry = paint(tube(0, 0, 0, THIGH, 0, 0, 0.085, 0.06), SHORTS);
const shinGeometry = paint(tube(0, 0, 0, SHIN, 0, 0, 0.055, 0.038), SKIN);
const shoeGeometry = paint(new THREE.BoxGeometry(0.25, 0.07, 0.09).translate(0.05, -0.03, 0), 0xf4f4f0);
const crankGeometry = paint(tube(0, 0, 0, CRANK_R, 0, 0, 0.015), 0x30363c);

function bodyGeometry(jersey: number): THREE.BufferGeometry {
  const frame = 0x22303c;
  const p: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, c: number) => p.push(paint(g, c));
  add(tube(0, 0.29, 0, -0.16, 0.86, 0, 0.02), frame); // seat tube
  add(tube(0, 0.29, 0, 0.36, 0.74, 0, 0.026), frame); // down tube
  add(tube(-0.13, 0.78, 0, 0.35, 0.82, 0, 0.02), frame); // top tube
  add(tube(WHEELS[0], WHEEL_R, 0, 0, 0.29, 0, 0.014), frame);
  add(tube(WHEELS[0], WHEEL_R, 0, -0.13, 0.78, 0, 0.012), frame);
  add(tube(0.35, 0.86, 0, WHEELS[1], WHEEL_R, 0, 0.018), frame); // fork
  add(new THREE.BoxGeometry(0.26, 0.05, 0.13).translate(-0.19, 0.9, 0), 0x14181c); // saddle
  add(tube(0.36, 0.88, 0, 0.44, 0.92, 0, 0.018), frame);
  add(tube(0.44, 0.92, -0.2, 0.44, 0.92, 0.2, 0.016), 0x14181c); // bars
  for (const z of [-0.2, 0.2]) add(tube(0.44, 0.92, z, 0.55, 0.9, z, 0.02), 0x14181c);
  // Rider
  add(tube(-0.24, 1.0, 0, 0.17, 1.38, 0, 0.13, 0.165), jersey);
  add(new THREE.SphereGeometry(0.155, 8, 6).translate(-0.24, 1.01, 0), SHORTS);
  add(new THREE.SphereGeometry(0.16, 8, 6).translate(0.16, 1.38, 0), jersey);
  for (const z of [-1, 1]) {
    add(tube(0.17, 1.38, z * 0.17, 0.3, 1.13, z * 0.22, 0.05, 0.042), jersey);
    add(tube(0.3, 1.13, z * 0.22, 0.52, 0.95, z * 0.2, 0.038, 0.03), SKIN);
  }
  add(tube(0.2, 1.42, 0, 0.28, 1.52, 0, 0.055), SKIN);
  add(new THREE.SphereGeometry(0.105, 10, 8).translate(0.32, 1.58, 0), SKIN);
  const helmet = new THREE.SphereGeometry(0.135, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55).scale(1.25, 0.95, 1);
  add(helmet.rotateZ(-0.25).translate(0.3, 1.61, 0), jersey);
  return mergeGeometries(p);
}

export class Cyclist {
  readonly group = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];
  private readonly legs: { thigh: THREE.Mesh; shin: THREE.Mesh; shoe: THREE.Mesh; crank: THREE.Mesh; phase: number }[] = [];
  private readonly material: THREE.MeshLambertMaterial;
  private readonly body: THREE.Mesh;
  private pedal = Math.random() * 6;
  private roll = 0;

  constructor(look: CyclistLook) {
    this.material = new THREE.MeshLambertMaterial(look.ghost
      ? { color: 0x8fe9ff, transparent: true, opacity: 0.45, emissive: 0x2a8fb0, depthWrite: false }
      : { vertexColors: true });
    const mesh = (g: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(g, this.material);
      m.castShadow = !!look.shadows;
      this.group.add(m);
      return m;
    };
    this.body = mesh(bodyGeometry(look.jersey));
    for (const x of WHEELS) {
      const w = mesh(wheelGeometry);
      w.position.set(x, WHEEL_R, 0);
      this.wheels.push(w);
    }
    for (const side of [-1, 1]) {
      const leg = {
        thigh: mesh(thighGeometry), shin: mesh(shinGeometry), shoe: mesh(shoeGeometry), crank: mesh(crankGeometry),
        phase: side > 0 ? 0 : Math.PI,
      };
      for (const m of [leg.thigh, leg.shin, leg.shoe]) m.position.z = side * 0.11;
      leg.crank.position.set(CRANK.x, CRANK.y, side * 0.07);
      this.legs.push(leg);
    }
    this.animate(0, 0, 0);
  }

  animate(dt: number, speed: number, cadence: number): void {
    this.pedal -= (cadence / 60) * Math.PI * 2 * dt; // clockwise seen from the right-hand side
    this.roll -= (speed / WHEEL_R) * dt;
    for (const w of this.wheels) w.rotation.z = this.roll;
    for (const leg of this.legs) {
      const a = this.pedal + leg.phase;
      leg.crank.rotation.z = a;
      const fx = CRANK.x + Math.cos(a) * CRANK_R;
      const fy = CRANK.y + Math.sin(a) * CRANK_R + 0.06;
      const dx = fx - HIP.x;
      const dy = fy - HIP.y;
      const reach = Math.min(Math.hypot(dx, dy), THIGH + SHIN - 0.005);
      const aim = Math.atan2(dy, dx);
      const bend = Math.acos((THIGH ** 2 + reach ** 2 - SHIN ** 2) / (2 * THIGH * reach));
      const thigh = aim + bend; // knees point forward
      const kx = HIP.x + Math.cos(thigh) * THIGH;
      const ky = HIP.y + Math.sin(thigh) * THIGH;
      leg.thigh.position.x = HIP.x;
      leg.thigh.position.y = HIP.y;
      leg.thigh.rotation.z = thigh;
      leg.shin.position.x = kx;
      leg.shin.position.y = ky;
      leg.shin.rotation.z = Math.atan2(fy - ky, fx - kx);
      leg.shoe.position.x = fx;
      leg.shoe.position.y = fy;
    }
  }

  dispose(): void {
    this.body.geometry.dispose();
    this.material.dispose();
  }
}
