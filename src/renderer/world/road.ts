import * as THREE from 'three';
import type { Course } from '../../shared/course';
import { Roads } from '../../shared/roads';
import type { Ground } from './ground';
import { Junctions } from './junctions';
import { hash, smoothstep } from './noise';
import { HALF, PROFILE } from './profile';
import { grain } from './relief';
import { look, snowcapped, snowy } from './season';
import { glsl, light, ORDER } from './sky';

export { HALF };
const ROAD_CHUNK = 20; // samples per piece of road
const SUB = 10; // drawn slices per sample
const PATTERN = 72; // metres after which markings, asphalt and wear all line up again

/** Height of the sloping ground drawn beside the road, `road` metres from its middle. */
export const vergeHeight = (roadHeight: number, road: number) =>
  roadHeight - (road < HALF + 1.6 ? 0.035 + (road - HALF) * 0.128 : 0.24 + (road - HALF - 1.6) * 0.43);

export interface RoadTextures {
  asphalt: THREE.Texture; asphaltN: THREE.Texture; wear: THREE.Texture;
  gravel: THREE.Texture; gravelN: THREE.Texture; grass: THREE.Texture; noise: THREE.Texture; rough: THREE.Texture;
}

/** Leaves blow to the edges of the road in autumn. A plough keeps it open in winter, white with salt and with snow along the edges. */
function seasonOnRoad(): string {
  if (look.leaves === 'turned') {
    const tone = (k: number) => glsl(look.hues[k % look.hues.length].clone().multiplyScalar(0.13));
    return `vec3 leaf = texture2D(tNoise, vLane.xy / 0.6 + 0.4).rgb;
        vec3 swirl = texture2D(tNoise, vLane.yx / vec2(6.0, 7.1)).rgb;
        float fallen = smoothstep(0.72, 0.76, leaf.g * 0.55 + swirl.g * 0.32 + slow.b * 0.14 + 0.16 * smoothstep(1.8, 3.9, abs(x)));
        diffuseColor.rgb = mix(diffuseColor.rgb, leaf.r > 0.5 ? ${tone(0)} : leaf.b > 0.5 ? ${tone(3)} : ${tone(1)}, fallen * 0.9);`;
  }
  return snowy() ? `float salt = snowDeep();
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.31, 0.33),
          salt * (0.16 + 0.3 * smoothstep(0.35, 0.7, slow.g * 0.6 + chip.r * 0.4)));
        float packed = salt * smoothstep(0.5, 0.62, smoothstep(2.6, 4.1, abs(x)) * 0.8 + (chip.g - 0.5) * 0.45 + (slow.r - 0.5) * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, SNOW * 0.9, packed * 0.92);` : '';
}

function surfaceMaterial(t: RoadTextures): THREE.MeshStandardMaterial {
  const roadSeason = seasonOnRoad();
  const m = new THREE.MeshStandardMaterial({ map: t.asphalt, normalMap: t.asphaltN, normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.9 });
  m.onBeforeCompile = (s) => {
    s.uniforms.tWear = { value: t.wear };
    s.uniforms.tNoise = { value: t.noise };
    s.uniforms.tRough = { value: t.rough };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 lane; varying vec3 vLane;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLane = lane;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tWear, tNoise, tRough; varying vec3 vLane; float roadGloss; float wetness;
        float stripe(float x, float at, float halfWidth) { float w = fwidth(x) + 0.004;
        return 1.0 - smoothstep(halfWidth - w, halfWidth + w, abs(x - at)); }`)
      // vLane: metres right of centre, metres along, and how much overtaking is forbidden.
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 wear = texture2D(tWear, vec2(vLane.x / 7.8 + 0.5, vLane.y / 36.0)).rgb;
        vec3 slow = texture2D(tNoise, vec2(vLane.x / 24.0, vLane.y / 72.0)).rgb;
        vec3 chip = texture2D(tNoise, vLane.xy / 1.5).rgb;
        diffuseColor.rgb *= vec3(1.08, 1.02, 0.94) * (0.66 + 0.7 * wear.b) * (0.85 + 0.3 * slow.r);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), wear.r * 0.5);
        diffuseColor.rgb *= 1.0 - 0.6 * wear.g;
        float x = vLane.x;
        float edge = max(stripe(x, -3.42, 0.055), stripe(x, 3.42, 0.055));
        float dash = step(fract(vLane.y / 12.0), 0.27);
        float solid = step(0.5, vLane.z);
        float centre = mix(stripe(x, 0.0, 0.055) * dash, max(stripe(x, -0.11, 0.05), stripe(x, 0.11, 0.05)), solid);
        float worn = smoothstep(0.24, 0.5, chip.b * 0.55 + chip.g * 0.3 + slow.g * 0.35 - wear.g * 0.5 - wear.r * 0.35);
        vec3 paint = mix(vec3(0.72, 0.72, 0.69), vec3(0.78, 0.47, 0.055), step(edge, centre));
        float painted = max(edge, centre) * worn * 0.93;
        diffuseColor.rgb = mix(diffuseColor.rgb, paint * (0.75 + 0.35 * wear.b), painted);
        // Dust and grit gather outside the edge line.
        float dust = smoothstep(3.45, 3.95, abs(x) + (chip.g - 0.5) * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.18, 0.145), dust * 0.55);
        ${roadSeason}
        // tar and paint are smoother than stone
        roadGloss = mix(texture2D(tRough, vMapUv).r + (wear.b - 0.5) * 0.16, 0.58, max(wear.r * 0.6, painted));
        ${light.wet ? `// Wet tarmac is darker and shines, with standing water in the worn wheel tracks.
        float pool = smoothstep(0.55, 0.74, slow.g * 0.6 + chip.r * 0.12 + slow.b * 0.35);
        diffuseColor.rgb *= mix(0.62, 0.42, pool);
        roadGloss = mix(0.34 + 0.12 * chip.g, 0.05, pool); wetness = pool;` : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${light.wet ? 'normal = normalize(mix(normal, nonPerturbedNormal, 0.45 + 0.5 * wetness));' : ''}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roadGloss;');
  };
  m.customProgramCacheKey = () => 'road';
  return m;
}

function vergeMaterial(t: RoadTextures, tint: THREE.Color): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: t.gravel, normalMap: t.gravelN, roughness: 0.95 });
  m.onBeforeCompile = (s) => {
    s.uniforms.tGrass = { value: t.grass };
    s.uniforms.tNoise = { value: t.noise };
    s.uniforms.tRough = { value: t.rough };
    s.uniforms.cGrass = { value: tint.clone().multiply(look.grass) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 lane; varying vec3 vLane;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLane = lane;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>',
        '#include <common>\nuniform sampler2D tGrass, tNoise, tRough; uniform vec3 cGrass; varying vec3 vLane; float vergeRough;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 n1 = texture2D(tNoise, vLane.xy / 9.0).rgb;
        vec3 n2 = texture2D(tNoise, vLane.xy / 2.0).rgb;
        float out_ = abs(vLane.x) - 3.9;
        vec3 turf = texture2D(tGrass, vLane.xy / 3.0).rgb * cGrass * (0.45 + 0.6 * n1.r);
        diffuseColor.rgb = mix(vec3(0.17, 0.155, 0.13), diffuseColor.rgb, 0.5) * vec3(0.8, 0.76, 0.68);
        float green = smoothstep(0.2, 0.95, out_ + (n1.g - 0.5) * 1.5 + (n2.b - 0.5) * 0.7);
        diffuseColor.rgb = mix(diffuseColor.rgb, turf, green);
        ${look.leaves === 'turned' ? `vec3 leaf = texture2D(tNoise, vLane.xy / 0.6 + 0.4).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, leaf.r > 0.5 ? ${glsl(look.hues[0].clone().multiplyScalar(0.12))} : ${glsl(look.hues[Math.min(3, look.hues.length - 1)].clone().multiplyScalar(0.12))}, 0.85 * smoothstep(0.55, 0.6, leaf.g * 0.8 + n1.b * 0.2));` : ''}
        ${snowy() ? 'float bank = snowDeep() * smoothstep(0.1, 0.35, out_ * 0.5 + (n2.b - 0.5) * 0.4 + (n1.g - 0.5) * 0.3 + 0.2);\n        diffuseColor.rgb = mix(diffuseColor.rgb, SNOW * (0.82 + 0.16 * smoothstep(0.0, 1.2, out_)), bank);' : ''}
        // The broken edge of the tarmac.
        float tar = 1.0 - smoothstep(0.02, 0.07, out_ + (n2.b - 0.5) * 0.35 + (n1.g - 0.5) * 0.2);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.05, 0.052), tar * 0.85);
        vergeRough = mix(texture2D(tRough, vMapUv).g, 0.86, green);${snowy() ? '\n        vergeRough = mix(vergeRough, 0.8, bank);' : ''}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vergeRough;');
  };
  m.customProgramCacheKey = () => 'verge';
  return m;
}

/** A piece of road by its samples, and the distances between which it is drawn. */
export interface Piece { from: number; to: number; start: number; end: number }

export class Road {
  private readonly surface: THREE.Material;
  private readonly verge: THREE.Material;
  private readonly steel = new THREE.MeshStandardMaterial({ color: 0x9aa0a3, metalness: 0.75, roughness: 0.48, side: THREE.DoubleSide });
  private readonly timber = snowcapped(new THREE.MeshStandardMaterial({ color: 0x5d4a38, roughness: 1, ...grain('y') }));
  private readonly post = new THREE.BoxGeometry(0.15, 1.5, 0.2);
  private readonly delineator: THREE.BufferGeometry;
  private readonly plastic = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  /** Samples where the course retraces road already drawn, as on an out-and-back. */
  private readonly repeated: Uint8Array;
  private readonly pieces: Piece[] = [];
  private readonly junctions: Junctions | null;

  constructor(private readonly course: Course, private readonly ground: Ground, t: RoadTextures, grass: THREE.Color) {
    this.surface = surfaceMaterial(t);
    this.verge = vergeMaterial(t, grass);
    this.delineator = new THREE.BoxGeometry(0.03, 1.05, 0.1, 1, 8, 1);
    const p = this.delineator.attributes.position;
    const col = new Float32Array(p.count * 3).fill(0.85);
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.25 && p.getY(i) < 0.42) col.set([1, 0.55, 0.05], i * 3);
    this.delineator.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.junctions = course instanceof Roads ? new Junctions(course) : null;
    for (let first = 0, k = 0; first < course.n - 1; first = course.road(first)[1] + 1, k++) {
      const last = course.road(first)[1];
      const [start, end] = this.junctions?.open(k) ?? [0, course.lapLength - 0.001];
      for (let from = first; from < last; from += ROAD_CHUNK) this.pieces.push({ from, to: Math.min(last, from + ROAD_CHUNK), start, end });
    }
    this.repeated = this.junctions ? new Uint8Array(course.n) : findRepeats(course);
  }

  /** Pieces of road, then junctions. */
  get count(): number { return this.pieces.length + (this.junctions?.count ?? 0); }

  /** The samples of a piece of road, or null for a junction. */
  piece(c: number): Piece | null { return this.pieces[c] ?? null; }

  /** The middle of a piece or junction. */
  middle(c: number): { x: number; y: number } {
    const p = this.pieces[c];
    if (!p) return (this.course as Roads).junction(c - this.pieces.length);
    const i = Math.min(p.to, p.from + ROAD_CHUNK / 2);
    return { x: this.course.x[i], y: this.course.y[i] };
  }

  /** Height of the tarmac inside a junction, where roads of different slopes are evened out, or null elsewhere. */
  heightAt(x: number, y: number): number | null { return this.junctions?.heightAt(x, y) ?? null; }

  isRepeated(i: number): boolean { return this.repeated[i] === 1; }

  /** Height the land falls away beside the road; positive means a drop. */
  private dropAt(d: number, side: number): number {
    const e = this.course.lane(d, side * (HALF + 9));
    return e.z - this.ground.sample(e.x, e.y).height;
  }

  chunk(c: number): THREE.Group {
    const { course } = this;
    const piece = this.pieces[c];
    if (!piece) return this.junction(c - this.pieces.length);
    const { from, to } = piece;
    const [first, last] = course.road(from);
    const wx = course.x[from];
    const wy = course.y[from];
    const group = new THREE.Group();
    group.userData = { wx, wy };
    const W = PROFILE.length;
    const pos: number[] = [];
    const uv: number[] = [];
    const lane: number[] = [];
    const top: number[] = [];
    const side: number[] = [];
    const rows = (to - from) * SUB;
    const start = (from * course.step) % PATTERN;
    for (let r = 0; r <= rows; r++) {
      const i = from + Math.min(to - from - 1, Math.floor(r / SUB));
      const local = (r / SUB) * course.step;
      const d = Math.max(piece.start, Math.min(from * course.step + local, piece.end));
      const heading = (x: number) => course.segmentHeading(this.junctions
        ? Math.max(first * course.step, Math.min(x, last * course.step - 0.01)) : x);
      const bend = heading(d + 45) - heading(d - 45);
      const turn = Math.abs(Math.atan2(Math.sin(bend), Math.cos(bend)));
      const noPassing = Math.max(this.junctions ? 1 - smoothstep(40, 41, Math.min(d - piece.start, piece.end - d)) : 0,
        smoothstep(0.12, 0.2, turn), smoothstep(0.045, 0.055, Math.abs(course.gradeAt(d))));
      // The same rounded line the riders follow, so bends are curves and they stay on the road.
      const e = course.crossing(d);
      const run = d - from * course.step;
      for (const p of PROFILE) {
        pos.push(e.x + e.nx * p.o - wx, e.z + p.dz, -(e.y + e.ny * p.o - wy));
        uv.push(p.o / 2.4, (start + run) / 2.4);
        lane.push(p.o, start + run, noPassing);
      }
      if (r === rows || (this.repeated[i] && this.repeated[i + 1])) continue;
      // inside a junction
      if (from * course.step + local + course.step / SUB <= piece.start || from * course.step + local >= piece.end) continue;
      const a = r * W;
      for (let k = 0; k < W - 1; k++) (k >= 2 && k < W - 3 ? top : side).push(a + k, a + k + 1, a + k + W, a + k + 1,
        a + k + W + 1, a + k + W);
    }
    if (top.length) group.add(this.paved(pos, uv, lane, top, side));
    this.furniture(group, piece, wx, wy);
    return group;
  }

  private junction(j: number): THREE.Group {
    const { x, y, position, uv, lane, surface, verge, rim } = this.junctions!.paving(j);
    const group = new THREE.Group();
    group.userData = { wx: x, wy: y, rim };
    group.add(this.paved(position, uv, lane, surface, verge));
    return group;
  }

  /** Tarmac and its shoulders as one mesh. */
  private paved(pos: number[], uv: number[], lane: number[], top: number[], side: number[]): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('lane', new THREE.Float32BufferAttribute(lane, 3));
    g.setIndex([...top, ...side]);
    g.computeVertexNormals();
    g.addGroup(0, top.length, 0);
    g.addGroup(top.length, side.length, 1);
    const m = new THREE.Mesh(g, [this.surface, this.verge]);
    m.renderOrder = ORDER.road;
    m.receiveShadow = true;
    return m;
  }

  /** Guard rails above drops, and marker posts elsewhere. */
  private furniture(group: THREE.Group, { from, to, start, end }: Piece, wx: number, wy: number): void {
    const { course } = this;
    const posts: THREE.Matrix4[] = [];
    const markers: THREE.Matrix4[] = [];
    const rail: number[] = [];
    const index: number[] = [];
    const shape = [[0.44, 0], [0.5, 0.05], [0.56, 0.05], [0.6, 0], [0.64, 0.05], [0.7, 0.05], [0.76, 0]];
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    for (const s of [-1, 1]) {
      let last = -1;
      for (let i = from; i < to; i++) {
        const d0 = i * course.step;
        if (this.repeated[i] || (this.junctions && (d0 < start + 8 || d0 + course.step > end - 8))) { last = -1; continue; }
        const exposed = this.dropAt(d0, s) > 2.6 && this.dropAt(d0 + course.step, s) > 2.6;
        if (!exposed) {
          last = -1;
          if (i % 5 === 0 && hash(i, 77) < 0.6) {
            const c = course.crossing(d0);
            if (Math.hypot(c.nx, c.ny) < 0.95) continue; // inside a tight bend it would stand on the road
            const e = course.lane(d0, s * (HALF + 1.25));
            markers.push(new THREE.Matrix4().compose(new THREE.Vector3(e.x - wx, e.z + 0.35, -(e.y - wy)),
              q.setFromAxisAngle(up, course.segmentHeading(d0)), new THREE.Vector3(1, 1, 1)));
          }
          continue;
        }
        const pieces = 8;
        for (let k = last < 0 ? 0 : 1; k <= pieces; k++) {
          const d = Math.min(course.lapLength - 0.001, d0 + (k / pieces) * course.step);
          const base = rail.length / 3;
          for (const [y, out] of shape) {
            const e = course.lane(d, s * (HALF + 1.0 - out));
            rail.push(e.x - wx, e.z + y - 0.12, -(e.y - wy));
          }
          if (last >= 0) {
            for (let j = 0; j < shape.length - 1; j++) index.push(last + j, base + j, last + j + 1, base + j, base + j + 1, last + j + 1);
          }
          last = base;
          if (k % 2 === 1) {
            const e = course.lane(d, s * (HALF + 1.13));
            posts.push(new THREE.Matrix4().compose(new THREE.Vector3(e.x - wx, e.z - 0.12, -(e.y - wy)),
              q.setFromAxisAngle(up, course.segmentHeading(d)), new THREE.Vector3(1, 1, 1)));
          }
        }
      }
    }
    if (index.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(rail, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.steel);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    for (const [list, geo, mat] of [[posts, this.post, this.timber], [markers, this.delineator, this.plastic]] as const) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = im.receiveShadow = true;
      im.userData.shared = true;
      group.add(im);
    }
  }

}

function findRepeats(course: Course): Uint8Array {
  const repeated = new Uint8Array(course.n);
  const seen = new Map<number, number[]>();
  const cell = 20;
  const k = (a: number, b: number) => a * 100003 + b;
  for (let i = 0; i < course.n; i++) {
    const cx = Math.floor(course.x[i] / cell);
    const cy = Math.floor(course.y[i] / cell);
    for (let a = cx - 1; a <= cx + 1 && !repeated[i]; a++) {
      for (let b = cy - 1; b <= cy + 1 && !repeated[i]; b++) {
        for (const j of seen.get(k(a, b)) ?? []) {
          if (i - j < 8 || repeated[j]) continue;
          if (distanceToSegment(course, i, j) < 1.5) { repeated[i] = 1; break; }
        }
      }
    }
    const list = seen.get(k(cx, cy));
    if (list) list.push(i); else seen.set(k(cx, cy), [i]);
  }
  return repeated;
}

function distanceToSegment(c: Course, i: number, j: number): number {
  const e = Math.min(c.n - 1, j + 1);
  const dx = c.x[e] - c.x[j];
  const dy = c.y[e] - c.y[j];
  const f = Math.min(1, Math.max(0, ((c.x[i] - c.x[j]) * dx + (c.y[i] - c.y[j]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(c.x[i] - c.x[j] - f * dx, c.y[i] - c.y[j] - f * dy);
}
