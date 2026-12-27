import * as THREE from 'three';
import { type GridSpot, type HeightGrid, readGrid } from './land';
import { hash, noise } from './noise';
import { vergeHeight } from './road';
import { paveKey } from './roadside';

const CELL = 8;
const REACH = 46;
const BLADES = 12;

/** Blades of grass and wild flowers around the rider, bending in the wind. */
export class Grass {
  readonly mesh: THREE.Mesh;
  private readonly time = { value: 0 };
  private readonly cells = new Map<number, Float32Array>();
  private readonly spots: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private at = { x: Infinity, y: Infinity };
  private readonly capacity: number;

  constructor(private readonly perMetre: number, tint: THREE.Color, dry: THREE.Color,
    private readonly gridAt: (x: number, y: number) => { grid: HeightGrid; ox: number; oy: number } | null, private readonly paved: Set<number>) {
    this.capacity = Math.ceil((2 * (REACH + CELL)) ** 2 * perMetre);
    const pos: number[] = [];
    const nor: number[] = [];
    const tip: number[] = [];
    const index: number[] = [];
    for (let b = 0; b < BLADES; b++) {
      const a = hash(b, 1) * Math.PI * 2;
      const r = Math.sqrt(hash(b, 2)) * 0.24;
      const h = 0.55 + 0.45 * hash(b, 3);
      const w = 0.0036 + 0.0022 * hash(b, 4);
      const face = hash(b, 5) * Math.PI * 2;
      const lean = 0.12 + 0.35 * hash(b, 6);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const base = pos.length / 3;
      for (const [t, k] of [[0, 1], [0.5, 0.8], [1, 0]]) {
        const bend = lean * t * t * h;
        for (const s of k ? [-1, 1] : [0]) {
          pos.push(x + Math.cos(face) * w * k * s - Math.sin(face) * bend, t * h, z + Math.sin(face) * w * k * s + Math.cos(face) * bend);
          nor.push(-Math.sin(face) * 0.35 + Math.cos(face) * s * 0.3, 1, Math.cos(face) * 0.35 + Math.sin(face) * s * 0.3);
          tip.push(t);
        }
      }
      index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
    }
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    this.geometry.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1));
    this.geometry.setIndex(index);
    this.spots = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    this.spots.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('spot', this.spots);
    this.geometry.instanceCount = 0;
    const m = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { time: this.time, cGrass: { value: tint }, cDry: { value: dry } });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float tip; attribute vec4 spot; uniform float time; varying float vTip; varying vec3 vKind;
          float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
        .replace('#include <beginnormal_vertex>', `
          float r1 = rnd(spot.xz + 0.17), r2 = rnd(spot.zx + 3.1);
          float turn = r1 * 6.2831853; float cs = cos(turn), sn = sin(turn);
          vec3 objectNormal = vec3(normal.x * cs + normal.z * sn, normal.y, normal.z * cs - normal.x * sn);`)
        .replace('#include <begin_vertex>', `
          vec3 root = (modelMatrix * vec4(spot.xyz, 1.0)).xyz;
          float away = length(root.xz - cameraPosition.xz);
          float tall = spot.w * (1.0 - smoothstep(-6.0, 0.0, away - mix(${(REACH - 22).toFixed(1)}, ${(REACH - 1).toFixed(1)}, r1))) * step(0.35, away);
          vec3 p = position * vec3(1.0 + away * 0.09, 1.0, 1.0 + away * 0.09);
          p = vec3(p.x * cs + p.z * sn, p.y * tall, p.z * cs - p.x * sn);
          float gust = sin(time * 1.7 + root.x * 0.35 + root.z * 0.2 - spot.x * 0.1) * 0.5 + sin(time * 3.9 + spot.z * 1.3) * 0.25 + 0.35;
          p.x += gust * tip * tip * tall * 0.32;
          vec3 transformed = spot.xyz + p;
          vTip = tip;
          vKind = vec3(r2, r1, tall);`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vTip; varying vec3 vKind; uniform vec3 cGrass, cDry;')
        .replace('#include <map_fragment>', `
          vec3 blade = mix(vec3(0.085, 0.112, 0.034), vec3(0.2, 0.25, 0.08), vTip * 0.85 + 0.15);
          blade *= mix(cGrass, cDry, smoothstep(0.5, 1.0, vKind.x)) * 1.18;
          blade = mix(blade, vec3(0.42, 0.34, 0.16), smoothstep(0.7, 1.0, vTip) * step(0.55, vKind.y) * 0.55);
          // One tuft in thirty is in flower.
          float bloom = step(0.966, vKind.y) * smoothstep(0.78, 0.9, vTip);
          blade = mix(blade, vKind.x < 0.45 ? vec3(0.85, 0.85, 0.8) : vKind.x < 0.75 ? vec3(0.8, 0.55, 0.04) : vec3(0.35, 0.2, 0.62), bloom);
          diffuseColor.rgb = blade;`)
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;')
        .replace('#include <aomap_fragment>', 'float deep = 0.58 + 0.42 * vTip; reflectedLight.indirectDiffuse *= deep; reflectedLight.indirectSpecular *= 0.3 * deep; reflectedLight.directDiffuse *= deep; reflectedLight.directSpecular *= 0.35;');
    };
    this.mesh = new THREE.Mesh(this.geometry, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.userData = { wx: 0, wy: 0 };
  }

  tick(seconds: number): void { this.time.value = seconds; }

  /** Forget planted cells, after the land under them was redrawn. */
  clear(): void { this.cells.clear(); this.at = { x: Infinity, y: Infinity }; }

  private cell(i: number, j: number): Float32Array | null {
    const id = i * 1000003 + j;
    const have = this.cells.get(id);
    if (have) return have;
    const x0 = i * CELL;
    const y0 = j * CELL;
    const land = this.gridAt(x0 + CELL / 2, y0 + CELL / 2);
    if (!land) return null;
    const n = Math.round(CELL * CELL * this.perMetre);
    const out = new Float32Array(n * 4);
    const at: GridSpot = [0, 0, 0, 0, 0];
    let k = 0;
    for (let t = 0; t < n; t++) {
      const x = x0 + hash(i * 311 + t, j) * CELL;
      const y = y0 + hash(i, j * 317 + t) * CELL;
      readGrid(land.grid, x - land.ox, y - land.oy, at);
      const road = at[1];
      // Mown thin by the road's edge, long in the ditch, sparse under trees.
      const edge = Math.min(1, Math.max(0, (road - 4.5) / 3.5));
      if (edge <= 0 || hash(t, i * 13 + j) > (0.5 + 0.5 * edge) * (1 - at[2] * 0.85) || this.paved.has(paveKey(x, y))) continue;
      if (at[4] > 0 && hash(j + t, i * 7) < at[4] * 0.94) continue; // a few tufts find a crack
      const patch = noise(x / 5, y / 5);
      const tall = (0.1 + 0.34 * patch * patch + 0.1 * hash(t, 9)) * (0.4 + 0.6 * edge);
      // Close in, the drawn ground is the sloping verge of the road.
      const verge = vergeHeight(at[3], road);
      out.set([x, Math.max(at[0], road < 9 ? verge : -1e4) - 0.02, y, tall], k * 4);
      k++;
    }
    const made = out.slice(0, k * 4);
    this.cells.set(id, made);
    return made;
  }

  gather(x: number, y: number): void {
    if (Math.hypot(x - this.at.x, y - this.at.y) < 3) return;
    this.at = { x, y };
    this.mesh.userData.wx = x;
    this.mesh.userData.wy = y;
    const data = this.spots.array as Float32Array;
    let k = 0;
    const ci = Math.floor(x / CELL);
    const cj = Math.floor(y / CELL);
    const span = Math.ceil(REACH / CELL);
    for (let i = ci - span; i <= ci + span; i++) {
      for (let j = cj - span; j <= cj + span; j++) {
        if (Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - y) > REACH + CELL * 0.7) continue;
        const c = this.cell(i, j);
        if (!c) continue;
        for (let t = 0; t < c.length && k < this.capacity; t += 4, k++) {
          data[k * 4] = c[t] - x;
          data[k * 4 + 1] = c[t + 1];
          data[k * 4 + 2] = -(c[t + 2] - y);
          data[k * 4 + 3] = c[t + 3];
        }
      }
    }
    this.spots.needsUpdate = true;
    this.geometry.instanceCount = k;
    if (this.cells.size > 900) {
      for (const id of [...this.cells.keys()].slice(0, 400)) this.cells.delete(id);
    }
  }

  dispose(): void { this.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
