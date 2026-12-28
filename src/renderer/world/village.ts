import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../../shared/course';
import type { Section } from '../../shared/section';
import type { Segment } from '../../shared/segments';
import type { Ground } from './ground';
import { hash } from './noise';
import { grain, relief, shade } from './relief';
import { HALF } from './road';
import { snowcapped } from './season';

/** What people have built along the road: houses, power lines and course arches. */

export function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Lap siding with shadow lines and weathering; white, so each house can be tinted. */
const siding = () => canvas(256, 256, (g) => {
  for (let y = 0; y < 16; y++) {
    const v = 224 + hash(y, 1) * 18;
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y * 16, 256, 16);
    g.fillStyle = 'rgba(0,0,0,.42)';
    g.fillRect(0, y * 16 + 14, 256, 2);
    g.fillStyle = 'rgba(0,0,0,.10)';
    g.fillRect(0, y * 16 + 11, 256, 3);
    g.fillStyle = 'rgba(0,0,0,.25)';
    g.fillRect(hash(y, 4) * 256, y * 16, 1, 14);
  }
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${hash(i, 7) > 0.5 ? '40,34,24' : '255,255,255'},.05)`;
    g.fillRect(hash(i, 5) * 256, hash(i, 6) * 256, 1 + hash(i, 8) * 2, 6 + hash(i, 9) * 30);
  }
});

/** The same boards as heights: each leans out over the one below. */
const sidingRelief = () => relief(256, 256, 2.2, (g) => {
  for (let y = 0; y < 16; y++) {
    for (let r = 0; r < 16; r++) {
      g.fillStyle = shade(r < 14 ? 0.25 + r * 0.05 : 0.1, 0.62 + hash(y, 1) * 0.12);
      g.fillRect(0, y * 16 + r, 256, 1);
    }
    g.fillStyle = shade(0.1, 0.9);
    g.fillRect(hash(y, 4) * 256, y * 16, 1, 14);
  }
  for (let i = 0; i < 700; i++) { // grain under the paint
    g.fillStyle = `rgba(${hash(i, 7) > 0.5 ? '0,240' : '255,150'},0,.07)`;
    g.fillRect(hash(i, 5) * 256, hash(i, 6) * 256, 10 + hash(i, 9) * 40, 1);
  }
});

const shingleRelief = () => relief(256, 256, 2.6, (g) => {
  g.fillStyle = shade(0, 1);
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 16; y++) {
    for (let x = -1; x < 12; x++) {
      const lift = hash(x, y) * 0.16;
      for (let r = 0; r < 14; r++) {
        g.fillStyle = shade(0.4 + lift + r * 0.028, 0.82 + hash(y, x) * 0.14);
        g.fillRect(x * 23 + (y % 2) * 11, y * 16 + r, 22, 1);
      }
    }
  }
  for (let i = 0; i < 5000; i++) { // grit
    g.fillStyle = `rgba(${hash(i, 3) > 0.5 ? '255,255' : '0,200'},0,.12)`;
    g.fillRect(hash(i, 1) * 256, hash(i, 2) * 256, 1, 1);
  }
});

const shingles = () => canvas(256, 256, (g) => {
  g.fillStyle = '#3a3a3c';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 16; y++) {
    for (let x = -1; x < 12; x++) {
      const v = 62 + hash(x, y) * 44;
      g.fillStyle = `rgb(${v + 3},${v},${v - 2})`;
      g.fillRect(x * 23 + (y % 2) * 11, y * 16, 22, 14);
    }
  }
});

const glass = () => canvas(128, 160, (g) => {
  g.fillStyle = '#f2f1ec';
  g.fillRect(0, 0, 128, 160);
  const sky = g.createLinearGradient(0, 0, 60, 160);
  sky.addColorStop(0, '#6e8799');
  sky.addColorStop(0.5, '#39474f');
  sky.addColorStop(1, '#1d2527');
  g.fillStyle = sky;
  g.fillRect(12, 12, 104, 136);
  g.fillStyle = 'rgba(236,228,206,.5)';
  g.fillRect(12, 12, 22, 136);
  g.fillRect(94, 12, 22, 136);
  g.fillStyle = '#f2f1ec';
  g.fillRect(61, 12, 6, 136);
  g.fillRect(12, 76, 104, 7);
});

interface Parts {
  walls: THREE.BufferGeometry;
  roof: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  stone: THREE.BufferGeometry;
}

function house(w: number, d: number, eaves: number, pitch: number, garage: boolean): Parts {
  const walls: THREE.BufferGeometry[] = [];
  const roof: THREE.BufferGeometry[] = [];
  const trim: THREE.BufferGeometry[] = [];
  const panes: THREE.BufferGeometry[] = [];
  const stone: THREE.BufferGeometry[] = [];
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);

  const gabled = (bw: number, bd: number, h: number, x: number, z: number) => {
    const rise = (bd / 2) * pitch;
    const shape = new THREE.Shape([[-bd / 2, -0.6], [bd / 2, -0.6], [bd / 2, h], [0, h + rise],
      [-bd / 2, h]].map(([a, b]) => new THREE.Vector2(a, b)));
    walls.push(new THREE.ExtrudeGeometry(shape, { depth: bw, bevelEnabled: false }).translate(0, 0,
      -bw / 2).rotateY(Math.PI / 2).translate(x, 0, z));
    const slope = Math.hypot(bd / 2, rise) + 0.55;
    const angle = Math.atan(pitch);
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(bw + 0.9, 0.14, slope);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * bw / 2.4, uv.getY(i) * slope / 2.4);
      roof.push(g.translate(0, 0.1, slope / 2 - 0.02).rotateX(angle).rotateY(s < 0 ? Math.PI : 0).translate(x, h + rise, z));
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) trim.push(box(0.16, h + 0.5, 0.16, x + sx * bw / 2, h / 2 - 0.25, z + sz * bd / 2));
    stone.push(box(bw + 0.08, 0.9, bd + 0.08, x, -0.25, z));
  };
  const window_ = (x: number, y: number, z: number, turn: number, s = 1) => {
    panes.push(new THREE.PlaneGeometry(1.15 * s, 1.45 * s).translate(0, 0, 0.06).rotateY(turn).translate(x, y, z));
    trim.push(new THREE.BoxGeometry(1.35 * s, 0.1, 0.16).translate(0, -0.78 * s, 0.04).rotateY(turn).translate(x, y, z));
  };
  gabled(w, d, eaves, 0, 0);
  const floors = eaves > 4 ? [1.75, 4.35] : [1.75];
  for (const [f, y] of floors.entries()) {
    for (let k = 0; k < 4; k++) {
      const x = (-0.375 + k * 0.25) * w;
      if (!(f === 0 && k === 1)) window_(x, y, d / 2, 0);
      window_(x, y, -d / 2, Math.PI);
    }
    for (const s of [-1, 1]) for (const z of [-0.24, 0.24]) window_(s * w / 2, y, z * d, s * Math.PI / 2);
  }
  // Door, steps and porch.
  const dx = -0.125 * w;
  trim.push(box(1.35, 2.35, 0.1, dx, 1.15, d / 2 + 0.03));
  stone.push(box(1.05, 2.1, 0.14, dx, 1.08, d / 2 + 0.05));
  trim.push(box(w * 0.6, 0.16, 2.1, dx + w * 0.06, 0.02, d / 2 + 1.05));
  for (const x of [-0.29, -0.1, 0.1, 0.29]) trim.push(box(0.13, 2.7, 0.13, dx + w * (0.06 + x), 1.35, d / 2 + 1.98));
  roof.push(new THREE.BoxGeometry(w * 0.64, 0.12, 2.5).rotateX(0.2).translate(dx + w * 0.06, 2.92, d / 2 + 1.1));
  stone.push(box(0.75, eaves + d * pitch * 0.5 + 0.9, 0.6, w * 0.3, (eaves + d * pitch * 0.5 + 0.9) / 2, -d * 0.12));
  if (garage) {
    gabled(5.6, 6.2, 2.7, w / 2 + 3.4, -0.6);
    trim.push(box(3.9, 2.25, 0.08, w / 2 + 3.4, 1.1, 2.53));
  }
  const clean = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map((g) => {
    const f = g.index ? g.toNonIndexed() : g;
    f.clearGroups();
    return f;
  }))!;
  // Boards run level on every wall, whichever way it faces.
  const boards = clean(walls);
  const { position: p, normal: n, uv } = boards.attributes;
  for (let i = 0; i < p.count; i++) uv.setXY(i, Math.abs(n.getX(i)) > 0.5 ? p.getZ(i) : p.getX(i), p.getY(i));
  return { walls: boards, roof: clean(roof), trim: clean(trim), glass: clean(panes), stone: clean(stone) };
}

const PAINTS = [0xe9e6dc, 0xd8d2c2, 0x8d9aa3, 0xa9b39a, 0x9c4a3c, 0x6e7f8a, 0xcdbb97, 0xf0eee8, 0x7a5a42];

export interface Spot { x: number; y: number; z: number; turn: number; kind: number; paint: number }

export class Village {
  private readonly models: Parts[] = [house(11, 7.5, 5.4, 0.75, false), house(13, 8, 2.9, 0.62, true), house(9.5, 7, 5.4, 0.95, true)];
  private readonly materials: Record<keyof Parts, THREE.MeshStandardMaterial>;
  private readonly wood = snowcapped(new THREE.MeshStandardMaterial({ color: 0x6a5642, roughness: 1, ...grain('y') }));
  private readonly wire = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.6 });
  private readonly pole: THREE.BufferGeometry;

  constructor(private readonly course: Course, private readonly ground: Ground) {
    const wallMap = siding();
    wallMap.repeat.set(1 / 2.6, 1 / 2.6);
    const boards = sidingRelief();
    for (const t of [boards.normalMap, boards.roughnessMap]) t.repeat.copy(wallMap.repeat);
    this.materials = {
      walls: new THREE.MeshStandardMaterial({ map: wallMap, ...boards, roughness: 1 }),
      roof: snowcapped(new THREE.MeshStandardMaterial({ map: shingles(), ...shingleRelief(), roughness: 1 })),
      trim: snowcapped(new THREE.MeshStandardMaterial({ color: 0xeceae3, roughness: 0.6 })),
      glass: new THREE.MeshStandardMaterial({ map: glass(), roughness: 0.12, metalness: 0.25 }),
      stone: snowcapped(new THREE.MeshStandardMaterial({ color: 0x77716a, roughness: 0.95 })),
    };
    const parts = [
      new THREE.CylinderGeometry(0.11, 0.16, 10.5, 10).translate(0, 4.4, 0),
      new THREE.BoxGeometry(0.1, 0.12, 2.3).translate(0, 8.9, 0),
      ...[-1.05, -0.4, 1.05].map((z) => new THREE.CylinderGeometry(0.035, 0.05, 0.2, 8).translate(0, 9.05, z)),
      new THREE.CylinderGeometry(0.24, 0.24, 0.85, 12).translate(0.32, 7.6, 0),
    ];
    this.pole = mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
  }

  /** Houses in a tile's clearings, set back from the road and facing it. */
  settle(ox: number, oy: number, tile: number): Spot[] {
    const out: Spot[] = [];
    if (this.course.file.wild) return out;
    const GRID = 40;
    for (let i = 0; i < tile / GRID; i++) {
      for (let j = 0; j < tile / GRID; j++) {
        const gx = Math.round(ox / GRID) + i;
        const gy = Math.round(oy / GRID) + j;
        const x = ox + (i + 0.3 + 0.4 * hash(gx, gy)) * GRID;
        const y = oy + (j + 0.3 + 0.4 * hash(gy, gx + 7)) * GRID;
        const g = this.ground.sample(x, y);
        if (g.lake || g.roadDistance < 24 || g.roadDistance > 75 || hash(gx + 5, gy + 9) > 0.42
          || this.ground.forest(x, y, g.roadDistance) > 0.32 || this.ground.taken(x, y)) continue;
        const e = 4;
        const sx = this.ground.sample(x + e, y);
        const sy = this.ground.sample(x, y + e);
        if (Math.hypot(sx.height - g.height, sy.height - g.height) / e > 0.16) continue;
        // Downhill in road distance is towards the road.
        const turn = Math.atan2(-(sx.roadDistance - g.roadDistance), sy.roadDistance - g.roadDistance);
        out.push({ x, y, z: g.height + 0.35, turn, kind: Math.floor(hash(gx, gy + 3) * 3),
          paint: PAINTS[Math.floor(hash(gx + 2, gy) * PAINTS.length)] });
      }
    }
    return out;
  }

  build(spots: Spot[], ox: number, oy: number): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const m = new THREE.Matrix4();
    const up = new THREE.Vector3(0, 1, 0);
    this.models.forEach((model, kind) => {
      const list = spots.filter((s) => s.kind === kind);
      if (!list.length) return;
      for (const [name, geometry] of Object.entries(model) as [keyof Parts, THREE.BufferGeometry][]) {
        const im = new THREE.InstancedMesh(geometry, this.materials[name], list.length);
        list.forEach((s, i) => {
          im.setMatrixAt(i, m.compose(new THREE.Vector3(s.x - ox, s.z, -(s.y - oy)), new THREE.Quaternion().setFromAxisAngle(up, s.turn),
            new THREE.Vector3(1, 1, 1)));
          if (name === 'walls') im.setColorAt(i, new THREE.Color(s.paint));
        });
        im.castShadow = im.receiveShadow = true;
        out.push(im);
      }
    });
    return out;
  }

  /** Poles and sagging wires along one stretch of road. */
  power(from: number, to: number, wx: number, wy: number, hidden: (i: number) => boolean): THREE.Object3D[] {
    const { course } = this;
    const EVERY = 3;
    const block = Math.floor(from / 160);
    if (course.file.wild || hash(block, 41) < 0.4) return [];
    const side = hash(block, 42) < 0.5 ? -1 : 1;
    const spot = (i: number) => {
      const d = Math.min(course.lapLength - 0.01, i * course.step);
      const e = course.lane(d, side * (HALF + 5.6));
      const g = this.ground.sample(e.x, e.y);
      return { p: new THREE.Vector3(e.x - wx, g.height, -(e.y - wy)), turn: course.segmentHeading(d),
        ok: !hidden(i) && g.roadDistance > 7.5 && !g.lake };
    };
    const poles: THREE.Matrix4[] = [];
    const wires: THREE.BufferGeometry[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = Math.ceil(from / EVERY) * EVERY; i < to; i += EVERY) {
      if (Math.floor(i / 160) !== block) continue;
      const a = spot(i);
      if (!a.ok) continue;
      const qa = new THREE.Quaternion().setFromAxisAngle(up, a.turn);
      poles.push(new THREE.Matrix4().compose(a.p, qa, new THREE.Vector3(1, 1, 1)));
      if (i + EVERY > course.road(i)[1] || Math.floor((i + EVERY) / 160) !== block) continue;
      const b = spot(i + EVERY);
      if (!b.ok) continue;
      const qb = new THREE.Quaternion().setFromAxisAngle(up, b.turn);
      for (const [z, y] of [[-1.05, 9.15], [-0.4, 9.15], [1.05, 9.15], [0.15, 6.9]]) {
        const s = new THREE.Vector3(0, y, z).applyQuaternion(qa).add(a.p);
        const e = new THREE.Vector3(0, y, z).applyQuaternion(qb).add(b.p);
        const mid = s.clone().add(e).multiplyScalar(0.5);
        mid.y -= 1.7;
        wires.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(s, mid, e), 12, 0.013, 3));
      }
    }
    const out: THREE.Object3D[] = [];
    if (poles.length) {
      const im = new THREE.InstancedMesh(this.pole, this.wood, poles.length);
      poles.forEach((p, i) => im.setMatrixAt(i, p));
      im.castShadow = im.receiveShadow = true;
      out.push(im);
    }
    if (wires.length) {
      const w = new THREE.Mesh(mergeGeometries(wires)!, this.wire);
      w.userData.own = true;
      out.push(w);
      for (const g of wires) g.dispose();
    }
    return out;
  }
}

/* ---------- arches ---------- */

function banner(text: string, bg: string, fg: string): THREE.Texture {
  return canvas(2048, 256, (g) => {
    const sheen = g.createLinearGradient(0, 0, 0, 256);
    sheen.addColorStop(0, 'rgba(255,255,255,.12)');
    sheen.addColorStop(1, 'rgba(0,0,0,.18)');
    g.fillStyle = bg;
    g.fillRect(0, 0, 2048, 256);
    g.fillStyle = sheen;
    g.fillRect(0, 0, 2048, 256);
    g.fillStyle = fg;
    g.globalAlpha = 0.85;
    g.fillRect(0, 0, 2048, 8);
    g.fillRect(0, 248, 2048, 8);
    g.globalAlpha = 1;
    let size = 150;
    g.font = `700 ${size}px "Segoe UI", sans-serif`;
    const width = g.measureText(text).width;
    if (width > 1850) size *= 1850 / width;
    g.font = `700 ${size}px "Segoe UI", sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 1024, 134);
  });
}

export interface Sign { d: number; object: THREE.Group }

/** An arch over the road at distance `d` of a course. */
export type ArchMaker = (course: Course, d: number, text: string, color: string) => Sign;

const START = '#12343b';

/** The two arches of a climb or sprint. */
export const segmentArches = (s: Segment): { d: number; text: string; color: string }[] => {
  const color = s.kind === 'climb' ? '#b03a24' : '#1c6f46';
  return [{ d: s.start, text: s.name.toUpperCase(), color }, { d: s.end, text: s.kind === 'climb' ? 'SUMMIT' : 'SPRINT FINISH', color }];
};

/** Makes aluminium truss arches, read by riders coming towards them. */
export function archMaker(): ArchMaker {
  const metal = new THREE.MeshStandardMaterial({ color: 0xc3c9cc, metalness: 0.9, roughness: 0.35 });
  const foot = new THREE.MeshStandardMaterial({ color: 0x24282b, roughness: 0.8 });
  const truss = (length: number) => {
    const parts: THREE.BufferGeometry[] = [];
    const R = 0.17;
    const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const dir = b.clone().sub(a);
      parts.push(new THREE.CylinderGeometry(r, r, dir.length(),
        6).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0),
        dir.normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
    };
    const corners = [[-R, -R], [R, -R], [R, R], [-R, R]];
    for (const [x, z] of corners) bar(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, length, z), 0.025);
    const steps = Math.round(length / 0.5);
    for (let i = 0; i < steps; i++) {
      corners.forEach(([x, z], k) => {
        const [x2, z2] = corners[(k + 1) % 4];
        bar(new THREE.Vector3(x, (i / steps) * length, z), new THREE.Vector3(x2, ((i + 1) / steps) * length, z2), 0.011);
      });
    }
    return mergeGeometries(parts)!;
  };
  const legs = truss(6.6);
  const beam = truss(11.2).translate(0, -5.6, 0).rotateX(Math.PI / 2);
  const block = new THREE.BoxGeometry(1.1, 0.45, 0.9);
  const sheet = new THREE.PlaneGeometry(10.4, 1.3);
  return (course, d, text, color) => {
    const group = new THREE.Group();
    const p = course.centre(d);
    group.userData = { wx: p.x, wy: p.y };
    const inner = new THREE.Group();
    inner.position.y = p.z - 0.3;
    inner.rotation.y = course.segmentHeading(d);
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.castShadow = o.receiveShadow = true;
      inner.add(o);
      return o;
    };
    for (const z of [-5.4, 5.4]) {
      add(legs, metal, 0, 0, z);
      add(block, foot, 0, 0.15, z);
    }
    add(beam, metal, 0, 6.45, 0);
    const cloth = new THREE.MeshStandardMaterial({ map: banner(text, color, '#ffffff'), roughness: 0.7 });
    const board = add(sheet, cloth, -0.24, 5.55, 0);
    board.rotation.y = -Math.PI / 2;
    const back = add(sheet, cloth, -0.2, 5.55, 0);
    back.rotation.y = Math.PI / 2;
    group.add(inner);
    return { d, object: group };
  };
}

/** Frees the lettering of an arch that is no longer needed. */
export function dropArch({ object }: Sign): void {
  object.traverse((o) => {
    const { material } = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    if (material?.map) { material.map.dispose(); material.dispose(); }
  });
}

/** Arches for the start, the finish and the segments. */
export function buildArches(course: Course, segments: Segment[], ride: Section): Sign[] {
  const make = archMaker();
  const arch = (d: number, text: string, color: string) => make(course, d, text, color);
  const signs = [arch(Math.min(40, course.lapLength / 4), course.isLoop ? 'START  /  LAP' : 'START', START)];
  if (!course.isLoop) signs.push(arch(course.lapLength - 5, 'FINISH', START));
  for (const s of segments) for (const a of segmentArches(s)) signs.push(arch(a.d, a.text, a.color));
  // Riding only a part has its own start and finish, unless an arch stands there already.
  const free = (d: number) => signs.every((s) => Math.abs(course.lapDistance(d) - s.d) > 60);
  if (ride.start > 0 && free(ride.start + 40)) signs.push(arch(course.lapDistance(ride.start + 40), 'START', START));
  if (free(ride.finish) && ride.finish % course.lapLength > 1) signs.push(arch(course.lapDistance(ride.finish), 'FINISH', START));
  return signs;
}
