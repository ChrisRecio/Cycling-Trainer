import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../../shared/course';
import { Roads } from '../../shared/roads';
import type { Ground } from './ground';
import { hash } from './noise';
import { HALF } from './road';
import { grain } from './relief';
import { snowcapped, snowy } from './season';
import { canvas, type Spot } from './village';

/** The small things beside a road: signs, driveways, mailboxes and fences. */

export type SignKind = { kind: 'bend'; side: 1 | -1 } | { kind: 'hill'; percent: number } | { kind: 'street'; name: string } | { kind: 'distance'; km: number };
/** `way` is -1 for a sign read by riders coming the other way along the course. */
export interface PlacedSign { d: number; sign: SignKind; way?: 1 | -1 }

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Where the signs of a course stand, worked out from its real bends, hills and road names. */
export function planSigns(course: Course): PlacedSign[] {
  if (course instanceof Roads) return course.edges.flatMap((_, k) => ([1, -1] as const).flatMap((way) => signsAlong(course, k, way)));
  const out: PlacedSign[] = [];
  const free = (d: number, room: number) => d > 60 && d < course.lapLength - 30 && out.every((s) => Math.abs(s.d - d) > room);
  for (const r of course.file.roads ?? []) if (r.name
    && free(r.d + 25, 200)) out.push({ d: r.d + 25, sign: { kind: 'street', name: r.name } });
  if (course.lapLength > 8000) {
    for (let km = 5; km * 1000 < course.lapLength; km += 5) if (free(km * 1000, 20)) out.push({ d: km * 1000,
      sign: { kind: 'distance', km } });
  }
  let calm = -Infinity; // a string of bends or a long hill gets one sign, not one for each
  let flat = -Infinity;
  for (let d = 100; d < course.lapLength - 100; d += 20) {
    const turn = wrap(course.segmentHeading(d + 50) - course.segmentHeading(d));
    if (Math.abs(turn) > 0.7) {
      if (d - calm > 300 && free(d - 60, 40)) out.push({ d: d - 60, sign: { kind: 'bend', side: turn > 0 ? -1 : 1 } });
      calm = d;
    }
    const grade = (course.elevation(Math.min(course.lapLength, d + 250)) - course.elevation(d)) / 250;
    if (Math.abs(grade) > 0.065 && d < course.lapLength - 250) {
      if (d - flat > 800 && free(d - 20, 40)) out.push({ d: d - 20, sign: { kind: 'hill', percent: Math.round(grade * 100) } });
      flat = d;
    }
  }
  return out.sort((a, b) => a.d - b.d);
}

/** The signs on one of many roads, for riders going one way: its name after the junction, then its bends and hills. */
function signsAlong(roads: Roads, edge: number, way: 1 | -1): PlacedSign[] {
  const { length } = roads.edges[edge];
  const named: PlacedSign = { d: Math.min(45, length / 3), sign: { kind: 'street', name: roads.nameOf(edge, way) } };
  return [named, ...planSigns(roads.alone(edge, way)).filter((s) => s.sign.kind !== 'distance' && s.d > named.d + 25)]
    .map((s) => ({ ...s, way, d: roads.distanceOn(edge, way > 0 ? s.d : length - s.d) }));
}

/** What a sign's picture needs to be told apart from the others. */
const signKey = (s: SignKind) => Object.values(s).join('|');

function face(s: SignKind): THREE.Texture {
  if (s.kind === 'street' || s.kind === 'distance') {
    const text = s.kind === 'street' ? s.name : `${s.km} km`;
    return canvas(512, s.kind === 'street' ? 96 : 256, (g) => {
      const h = g.canvas.height;
      g.fillStyle = '#0d5c3a';
      g.fillRect(0, 0, 512, h);
      g.strokeStyle = '#eef2ee';
      g.lineWidth = 5;
      g.strokeRect(7, 7, 498, h - 14);
      g.fillStyle = '#f4f7f4';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const size = s.kind === 'street' ? 58 : 150;
      g.font = `600 ${size}px "Segoe UI", sans-serif`;
      g.fillText(text, 256, h / 2 + 4, 470);
    });
  }
  // A yellow diamond, drawn upright on a square that stands on its corner.
  return canvas(256, 256, (g) => {
    g.fillStyle = '#f0b310';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = g.fillStyle = '#15130c';
    g.lineWidth = 7;
    g.strokeRect(12, 12, 232, 232);
    g.translate(128, 128);
    g.rotate(Math.PI / 4);
    if (s.kind === 'bend') {
      g.scale(s.side, 1);
      g.lineWidth = 21;
      g.beginPath();
      g.moveTo(-26, 78);
      g.lineTo(-26, 20);
      g.quadraticCurveTo(-26, -22, 24, -36);
      g.stroke();
      g.beginPath();
      g.moveTo(74, -50);
      g.lineTo(16, -70);
      g.lineTo(32, 0);
      g.fill();
      return;
    }
    const up = s.percent > 0;
    g.beginPath();
    g.moveTo(-82, 24);
    g.lineTo(82, 24);
    g.lineTo(up ? 82 : -82, -48);
    g.fill();
    g.font = '700 50px "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.fillText(`${Math.abs(s.percent)}%`, 0, 78);
  });
}

/** A strip of driveway: its middle line from the house to the road. */
export type Drive = { x: number; y: number }[];

const DRIVE = 1.5; // half its width
const PIECE = 3; // metres of fence between posts

type Heights = (x: number, y: number) => number;

export class Roadside {
  readonly signs: PlacedSign[];
  private readonly faces = new Map<string, THREE.MeshStandardMaterial>();
  private readonly metal = new THREE.MeshStandardMaterial({ color: 0x8d9396, metalness: 0.7, roughness: 0.5, side: THREE.DoubleSide });
  private readonly timber = snowcapped(new THREE.MeshStandardMaterial({ color: 0x83786a, roughness: 1, ...grain('x') }));
  private readonly paint = snowcapped(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
  private readonly gravel: THREE.MeshStandardMaterial;
  private readonly post = new THREE.BoxGeometry(0.06, 3.1, 0.05).translate(0.03, 0.95, 0);
  private readonly diamond = new THREE.PlaneGeometry(0.76, 0.76).rotateZ(Math.PI / 4).rotateY(-Math.PI / 2).translate(-0.02, 2.05, 0);
  private readonly street = new THREE.PlaneGeometry(1.5, 0.28).rotateY(-Math.PI / 2).translate(-0.02, 2.35, 0);
  private readonly board = new THREE.PlaneGeometry(0.9, 0.45).rotateY(-Math.PI / 2).translate(-0.02, 2.1, 0);
  private readonly backs = new Map([this.diamond, this.street, this.board].map((plate) => [plate, plate.clone().translate(0.008, 0, 0)]));
  private readonly fence: THREE.BufferGeometry;
  private readonly mailbox: THREE.BufferGeometry;

  constructor(private readonly course: Course, private readonly ground: Ground, gravel: THREE.Texture, noise: THREE.Texture) {
    this.signs = planSigns(course);
    this.gravel = driveMaterial(gravel, noise);
    // Split rails: a post, and two rails to the next one.
    this.fence = merge([
      new THREE.BoxGeometry(0.13, 1.5, 0.13).translate(0, 0.45, 0),
      new THREE.CylinderGeometry(0.05, 0.06, PIECE + 0.2, 6).rotateZ(Math.PI / 2).translate(PIECE / 2, 0.98, 0.04),
      new THREE.CylinderGeometry(0.06, 0.05, PIECE + 0.2, 6).rotateZ(Math.PI / 2).translate(PIECE / 2, 0.52, -0.04),
    ]);
    const box = new THREE.CylinderGeometry(0.09, 0.09, 0.48, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).translate(0, 1.2, 0);
    this.mailbox = merge([
      colored(new THREE.BoxGeometry(0.1, 1.5, 0.1).translate(0, 0.35, 0), 0x6b5a46),
      colored(box, 0x2b2e31),
      colored(new THREE.BoxGeometry(0.48, 0.12, 0.18).translate(0, 1.145, 0), 0x2b2e31),
      colored(new THREE.BoxGeometry(0.02, 0.15, 0.05).translate(-0.1, 1.27, 0.1), 0xb3261e),
    ]);
  }

  /** Signs along one stretch of road, on your right and facing you. */
  along(from: number, to: number, wx: number, wy: number, hidden: (i: number) => boolean): THREE.Object3D[] {
    const { course } = this;
    const out: THREE.Object3D[] = [];
    for (const { d, sign, way = 1 } of this.signs) {
      const i = Math.floor(d / course.step);
      if (i < from || i >= to || hidden(i)) continue;
      const e = course.lane(d, way * (HALF + 2));
      const g = this.ground.sample(e.x, e.y);
      if (g.roadDistance < HALF + 1.2 || g.lake) continue;
      const m = new THREE.Matrix4().makeRotationY(course.segmentHeading(d) + (way < 0 ? Math.PI : 0)).setPosition(e.x - wx,
        Math.max(g.height, e.z - 0.5), -(e.y - wy));
      const key = signKey(sign);
      let front = this.faces.get(key);
      if (!front) {
        front = new THREE.MeshStandardMaterial({ map: face(sign), roughness: 0.45 });
        this.faces.set(key, front);
      }
      const plate = sign.kind === 'street' ? this.street : sign.kind === 'distance' ? this.board : this.diamond;
      const back = this.backs.get(plate)!;
      for (const [geometry, material] of [[plate, front], [back, this.metal], [this.post, this.metal]] as const) {
        const o = new THREE.InstancedMesh(geometry, material, 1);
        o.setMatrixAt(0, m);
        o.castShadow = geometry !== plate;
        o.receiveShadow = true;
        out.push(o);
      }
    }
    return out;
  }

  /** The way from a house to the road, or null where there is no easy one. */
  driveway(s: Spot): Drive | null {
    const beside = s.kind === 0 ? 7.6 : (s.kind === 1 ? 6.5 : 4.75) + 3.4;
    const front = s.kind === 0 ? -1 : 2.6;
    const c = Math.cos(s.turn);
    const n = Math.sin(s.turn);
    let x = s.x + beside * c + front * n;
    let y = s.y + beside * n - front * c;
    let dx = n;
    let dy = -c;
    const out: Drive = [{ x, y }];
    for (let k = 0; k < 90; k++) {
      const here = this.ground.sample(x, y);
      if (here.lake || here.roadHeight < -1000) return null;
      if (here.roadDistance < HALF + 0.3) return out.length > 6 ? out : null;
      const gx = here.roadDistance - this.ground.sample(x + 0.5, y).roadDistance;
      const gy = here.roadDistance - this.ground.sample(x, y + 0.5).roadDistance;
      const len = Math.hypot(gx, gy);
      if (len > 0.05) { dx += (gx / len) * 0.25; dy += (gy / len) * 0.25; }
      const l = Math.hypot(dx, dy) || 1;
      dx /= l;
      dy /= l;
      x += dx;
      y += dy;
      out.push({ x, y });
    }
    return null;
  }

  /** Draws the driveways of a tile, lying on its land as drawn. */
  drives(list: Drive[], ox: number, oy: number, heights: Heights): THREE.Mesh | null {
    const pos: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    for (const drive of list) {
      drive.forEach((p, i) => {
        const a = drive[Math.max(0, i - 1)];
        const b = drive[Math.min(drive.length - 1, i + 1)];
        const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        // Wider where cars turn in from the road.
        const half = DRIVE + 1.6 * Math.max(0, 1 - (drive.length - 1 - i) / 4) ** 2;
        for (let k = 0; k <= 4; k++) {
          const o = (k / 2 - 1) * half;
          const x = p.x + ((b.y - a.y) / l) * o;
          const y = p.y - ((b.x - a.x) / l) * o;
          pos.push(x - ox, heights(x, y) + 0.05, -(y - oy));
          uv.push(k / 2 - 1, i);
          if (i && k) {
            const v = pos.length / 3 - 1;
            index.push(v - 6, v - 5, v - 1, v - 1, v - 5, v);
          }
        }
      });
    }
    if (!index.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.gravel);
    m.receiveShadow = true;
    return m;
  }

  /** Mailboxes at the end of driveways, and rail fences along some front yards. */
  yards(list: Drive[], paved: Set<number>, ox: number, oy: number): THREE.Object3D[] {
    const boxes: THREE.Matrix4[] = [];
    const rails: THREE.Matrix4[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (const drive of list) {
      const end = drive[drive.length - 1];
      const from = drive[drive.length - 4];
      const l = Math.hypot(end.x - from.x, end.y - from.y);
      const [dx, dy] = [(end.x - from.x) / l, (end.y - from.y) / l]; // towards the road
      const seed = [Math.round(end.x), Math.round(end.y)] as const;
      const bx = end.x - dx * 1.5 + dy * 3.4;
      const by = end.y - dy * 1.5 - dx * 3.4;
      const g = this.ground.sample(bx, by);
      if (g.roadDistance > HALF + 0.8) boxes.push(new THREE.Matrix4().makeRotationY(Math.atan2(dy, dx)).setPosition(bx - ox,
        Math.max(g.height, g.roadHeight - 0.35), -(by - oy)));
      if (hash(seed[0], seed[1]) < 0.45) continue;
      const mouth = drive.findLast((p) => this.ground.sample(p.x, p.y).roadDistance > HALF + 7.6);
      if (!mouth) continue;
      for (const side of [-1, 1]) {
        let x = mouth.x + dy * side * 2.6;
        let y = mouth.y - dx * side * 2.6;
        const pieces = 3 + Math.floor(hash(seed[0] + side, seed[1] + 5) * 6);
        for (let k = 0; k < pieces; k++) {
          const nx = x + dy * side * PIECE;
          const ny = y - dx * side * PIECE;
          const a = this.ground.sample(x, y);
          const b = this.ground.sample(nx, ny);
          const blocked = [0, 0.5, 1].some((t) => paved.has(paveKey(x + (nx - x) * t, y + (ny - y) * t)));
          if (blocked || a.lake || b.lake || b.roadDistance < HALF + 3 || Math.abs(a.height - b.height) > 1
            || this.ground.forest(nx, ny, b.roadDistance) > 0.3) break;
          const q = new THREE.Quaternion().setFromAxisAngle(up, Math.atan2(ny - y, nx - x))
            .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(b.height - a.height, PIECE)));
          rails.push(new THREE.Matrix4().compose(new THREE.Vector3(x - ox, a.height, -(y - oy)), q, new THREE.Vector3(1, 1, 1)));
          x = nx;
          y = ny;
        }
      }
    }
    const out: THREE.Object3D[] = [];
    for (const [matrices, geometry, material] of [[boxes, this.mailbox, this.paint], [rails, this.fence, this.timber]] as const) {
      if (!matrices.length) continue;
      const im = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = im.receiveShadow = true;
      out.push(im);
    }
    return out;
  }
}

/** A square metre of ground, for keeping grass and fences off driveways. */
export const paveKey = (x: number, y: number) => Math.floor(x) * 1000003 + Math.floor(y);

/** Every square metre under a driveway. */
export function* pavedBy(drive: Drive): Iterable<number> {
  for (const p of drive) {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) yield paveKey(p.x + i, p.y + j);
  }
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

function colored(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => c.toArray()[i % 3]), 3));
  return g;
}

/** Loose gravel with two wheel tracks, thinning out into the grass. */
function driveMaterial(gravel: THREE.Texture, noise: THREE.Texture): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, transparent: true, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.defines = { ...m.defines, USE_UV: '' };
  m.onBeforeCompile = (s) => {
    s.uniforms.tGravel = { value: gravel };
    s.uniforms.tNoise = { value: noise };
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tGravel, tNoise;')
      .replace('#include <map_fragment>', `
        vec2 at = vec2(vUv.x * 1.5, vUv.y);
        vec3 patches = texture2D(tNoise, at / 7.0).rgb;
        float track = exp(-pow((abs(vUv.x) - 0.5) / 0.22, 2.0));
        diffuseColor.rgb = mix(vec3(0.24, 0.215, 0.175), texture2D(tGravel, at / 2.0).rgb, 0.55) * (0.72 + 0.3 * patches.r + 0.22 * track);
        diffuseColor.a = smoothstep(0.0, 0.35, 1.0 - abs(vUv.x) + (patches.g - 0.5) * 0.5)
          * (0.45 + 0.55 * max(track, smoothstep(0.4, 0.6, patches.b)));
        ${snowy() ? 'float ruts = snowDeep() * (1.0 - 0.6 * track * smoothstep(0.35, 0.6, patches.r)); diffuseColor.rgb = mix(diffuseColor.rgb, SNOW * 0.92, ruts);' : ''}`);
  };
  m.customProgramCacheKey = () => 'drive';
  return m;
}
