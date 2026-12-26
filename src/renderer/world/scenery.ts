import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course } from '../../shared/course';
import type { Segment } from '../../shared/segments';
import { hash, noise, smoothstep } from './noise';
import type { Ground } from './ground';

/** Colours for each region. Shapes are shared. */
const THEMES: Record<string, { meadow: number; grass: number; forest: number; rock: number; leaf: number[]; pine: number }> = {
  adirondack: { meadow: 0x9dbb5c, grass: 0x7da550, forest: 0x54803f, rock: 0x8c8f8a, leaf: [0x6fa044, 0x88ad45, 0x5b9148], pine: 0x2f6146 },
  laurentian: { meadow: 0xa8bd62, grass: 0x82a857, forest: 0x567f49, rock: 0x93918c, leaf: [0x7fa94a, 0x9ab351, 0x679a4c], pine: 0x356a52 },
};

export const TILE = 320;

function colored(g: THREE.BufferGeometry, color: number, darkenBelow = 0): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color);
  const pos = flat.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = darkenBelow ? 0.72 + 0.28 * Math.min(1, pos.getY(i) / darkenBelow) : 1;
    arr.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  flat.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  flat.deleteAttribute('uv');
  flat.computeVertexNormals();
  return flat;
}

export class Scenery {
  readonly material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  readonly landMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly theme: (typeof THEMES)[string];
  private readonly pine: THREE.BufferGeometry;
  private readonly leafy: THREE.BufferGeometry;
  private readonly rock: THREE.BufferGeometry;
  private readonly house: THREE.BufferGeometry;

  constructor(private readonly ground: Ground, themeName: string) {
    this.theme = THEMES[themeName] ?? THEMES.adirondack;
    const cone = (r: number, h: number, y: number) => new THREE.ConeGeometry(r, h, 7).translate(0, y, 0);
    this.pine = mergeGeometries([
      colored(new THREE.CylinderGeometry(0.16, 0.24, 1.6, 5).translate(0, 0.8, 0), 0x6b4d36),
      colored(cone(2.0, 3.6, 3.0), this.theme.pine, 9),
      colored(cone(1.6, 3.2, 5.0), this.theme.pine, 9),
      colored(cone(1.05, 2.8, 7.0), this.theme.pine, 9),
    ]);
    this.leafy = mergeGeometries([
      colored(new THREE.CylinderGeometry(0.18, 0.28, 2.6, 5).translate(0, 1.3, 0), 0x7a614a),
      colored(new THREE.IcosahedronGeometry(2.1, 1).scale(1, 1.05, 1).translate(0, 4.3, 0), 0xffffff, 6),
      colored(new THREE.IcosahedronGeometry(1.4, 0).translate(1.1, 5.4, 0.4), 0xffffff, 6),
    ]);
    this.rock = colored(new THREE.DodecahedronGeometry(0.9, 0).scale(1.3, 0.7, 1), this.theme.rock);
    const roof = new THREE.CylinderGeometry(0.01, 5.4, 2.6, 4, 1).rotateY(Math.PI / 4).scale(1.15, 1, 0.9).translate(0, 5.2, 0);
    this.house = mergeGeometries([
      colored(new THREE.BoxGeometry(8, 4, 6).translate(0, 1.9, 0), 0xf1e9da),
      colored(roof, 0x8a4a3c),
      colored(new THREE.BoxGeometry(1.2, 2.2, 0.15).translate(0, 1.1, 3.02), 0x4d6a78),
      colored(new THREE.BoxGeometry(1.4, 1.1, 0.12).translate(-2.4, 2.3, 3.02), 0x9fc3d6),
      colored(new THREE.BoxGeometry(1.4, 1.1, 0.12).translate(2.4, 2.3, 3.02), 0x9fc3d6),
    ]);
  }

  /** One square of land. `cells` sets its detail; planted tiles also get trees. */
  tile(tx: number, ty: number, cells: number, planted: boolean): THREE.Group {
    const group = new THREE.Group();
    const ox = tx * TILE;
    const oy = ty * TILE;
    const size = TILE / cells;
    const N = cells + 3; // one extra ring that drops down as a skirt
    const pos = new Float32Array(N * N * 3);
    const col = new Float32Array(N * N * 3);
    const heights = new Float32Array(N * N);
    const meadow = new THREE.Color(this.theme.meadow);
    const grass = new THREE.Color(this.theme.grass);
    const wood = new THREE.Color(this.theme.forest);
    const rock = new THREE.Color(this.theme.rock);
    const c = new THREE.Color();
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const u = Math.min(cells, Math.max(0, i - 1)) * size;
        const v = Math.min(cells, Math.max(0, j - 1)) * size;
        const skirt = i === 0 || j === 0 || i === N - 1 || j === N - 1;
        const k = j * N + i;
        const g = this.ground.sample(ox + u, oy + v, size > 12 ? size * 0.07 : 0);
        heights[k] = g.height;
        pos.set([u, g.height - (skirt ? 14 : 0), -v], k * 3);
        const f = this.ground.forest(ox + u, oy + v);
        c.copy(meadow).lerp(grass, noise((ox + u) / 40, (oy + v) / 40)).lerp(wood, f * 0.85);
        c.lerp(rock, smoothstep(170, 420, g.height - this.baseHeight));
        const shade = 0.93 + 0.14 * hash(Math.round(ox + u), Math.round(oy + v));
        col.set([c.r * shade, c.g * shade, c.b * shade], k * 3);
      }
    }
    const index: number[] = [];
    for (let j = 0; j < N - 1; j++) {
      for (let i = 0; i < N - 1; i++) {
        const a = j * N + i;
        index.push(a, a + 1, a + N, a + 1, a + N + 1, a + N);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const land = new THREE.Mesh(geo, this.landMaterial);
    land.receiveShadow = true;
    group.add(land);
    if (planted) this.plant(group, ox, oy);
    group.userData = { wx: ox, wy: oy };
    return group;
  }

  baseHeight = 0;

  private plant(group: THREE.Group, ox: number, oy: number): void {
    const sets = {
      pine: [] as THREE.Matrix4[], leafy: [] as THREE.Matrix4[], rock: [] as THREE.Matrix4[], house: [] as THREE.Matrix4[],
    };
    const leafColors: THREE.Color[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const GRID = 13;
    for (let i = 0; i < TILE / GRID; i++) {
      for (let j = 0; j < TILE / GRID; j++) {
        const gx = Math.round(ox / GRID) + i;
        const gy = Math.round(oy / GRID) + j;
        const x = ox + (i + hash(gx, gy)) * GRID;
        const y = oy + (j + hash(gy, gx + 7)) * GRID;
        const r = hash(gx + 31, gy + 57);
        const forest = this.ground.forest(x, y);
        const chance = 0.035 + forest * 0.62;
        const isRock = r > 0.985;
        const isHouse = !isRock && forest < 0.15 && r > 0.9 && r < 0.925;
        if (r > chance && !isRock && !isHouse) continue;
        const g = this.ground.sample(x, y);
        if (g.roadDistance < (isHouse ? 24 : 8.5)) continue;
        if (isHouse && g.roadDistance > 90) continue;
        const s = isHouse ? 1 : 0.7 + hash(gx + 3, gy) * 0.75;
        q.setFromAxisAngle(up, hash(gx, gy + 91) * Math.PI * 2);
        m.compose(new THREE.Vector3(x - ox, g.height - 0.2, -(y - oy)), q, new THREE.Vector3(s, s * (0.9 + hash(gy, gx) * 0.35), s));
        if (isRock) sets.rock.push(m.clone());
        else if (isHouse) sets.house.push(m.clone());
        else if (hash(gx + 11, gy + 5) < 0.35 + 0.4 * noise(x / 500, y / 500 + 8)) sets.pine.push(m.clone());
        else {
          sets.leafy.push(m.clone());
          leafColors.push(new THREE.Color(this.theme.leaf[Math.floor(hash(gx, gy + 13) * this.theme.leaf.length)]));
        }
      }
    }
    for (const [name, list] of Object.entries(sets) as [keyof typeof sets, THREE.Matrix4[]][]) {
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(this[name], this.material, list.length);
      list.forEach((mat, k) => mesh.setMatrixAt(k, mat));
      if (name === 'leafy') leafColors.forEach((col, k) => mesh.setColorAt(k, col));
      mesh.castShadow = true;
      group.add(mesh);
    }
  }

  static disposeTile(group: THREE.Object3D): void {
    group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      else if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}

/* ---------- road ---------- */

const HALF = 3.9;
export const ROAD_CHUNK = 20; // samples per piece of road

function roadTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d')!;
  g.fillStyle = '#5b6066';
  g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 5000; i++) {
    const k = 78 + Math.floor(hash(i, 3) * 34);
    g.fillStyle = `rgb(${k},${k + 3},${k + 7})`;
    g.fillRect(hash(i, 1) * 256, hash(i, 2) * 512, 2, 2);
  }
  g.fillStyle = '#e9e9e2';
  g.fillRect(14, 0, 6, 512);
  g.fillRect(236, 0, 6, 512);
  g.fillStyle = '#e8b93a';
  g.fillRect(125, 0, 6, 220);
  const t = new THREE.CanvasTexture(c);
  t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class Road {
  private readonly surface = new THREE.MeshLambertMaterial({ map: roadTexture() });
  private readonly verge = new THREE.MeshLambertMaterial({ color: 0x9a9576 });
  private readonly post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 1, 0.12), new THREE.MeshLambertMaterial({ color: 0xf2f2ee }), 1);
  /** Samples where the course retraces road already drawn, as on an out-and-back. */
  private readonly repeated: Uint8Array;
  private readonly chunks: number;

  constructor(private readonly course: Course) {
    this.chunks = Math.ceil((course.n - 1) / ROAD_CHUNK);
    this.repeated = new Uint8Array(course.n);
    const seen = new Map<number, number[]>();
    const cell = 20;
    const k = (a: number, b: number) => a * 100003 + b;
    for (let i = 0; i < course.n; i++) {
      const cx = Math.floor(course.x[i] / cell);
      const cy = Math.floor(course.y[i] / cell);
      for (let a = cx - 1; a <= cx + 1 && !this.repeated[i]; a++) {
        for (let b = cy - 1; b <= cy + 1 && !this.repeated[i]; b++) {
          for (const j of seen.get(k(a, b)) ?? []) {
            if (i - j < 8 || this.repeated[j]) continue;
            if (distanceToSegment(course, i, j) < 1.5) { this.repeated[i] = 1; break; }
          }
        }
      }
      const list = seen.get(k(cx, cy));
      if (list) list.push(i); else seen.set(k(cx, cy), [i]);
    }
  }

  get count(): number { return this.chunks; }

  chunk(c: number): THREE.Group {
    const { course } = this;
    const from = c * ROAD_CHUNK;
    const to = Math.min(course.n - 1, from + ROAD_CHUNK);
    const wx = course.x[from];
    const wy = course.y[from];
    const group = new THREE.Group();
    group.userData = { wx, wy };
    const profile = [
      { o: -HALF - 5, dz: -1.5 }, { o: -HALF - 0.9, dz: -0.05 }, { o: -HALF, dz: 0 },
      { o: HALF, dz: 0 }, { o: HALF + 0.9, dz: -0.05 }, { o: HALF + 5, dz: -1.5 },
    ];
    const pos: number[] = [];
    const uv: number[] = [];
    const top: number[] = [];
    const side: number[] = [];
    const posts: THREE.Matrix4[] = [];
    for (let i = from; i <= to; i++) {
      const [nx, ny, stretch] = this.normal(i);
      for (const p of profile) {
        const o = p.o * (Math.abs(p.o) <= HALF ? stretch : 1);
        pos.push(course.x[i] - wx + nx * o, course.z[i] + p.dz, -(course.y[i] - wy + ny * o));
        uv.push((p.o + HALF) / (2 * HALF), (i * course.step) / 12);
      }
      if (i < to && !(this.repeated[i] && this.repeated[i + 1])) {
        const a = (i - from) * 6;
        for (let k = 0; k < 5; k++) {
          (k === 2 ? top : side).push(a + k, a + k + 1, a + k + 6, a + k + 1, a + k + 7, a + k + 6);
        }
        if (i % 3 === 0) {
          for (const o of [-HALF - 1.4, HALF + 1.4]) {
            posts.push(new THREE.Matrix4().makeTranslation(course.x[i] - wx + nx * o, course.z[i] + 0.25, -(course.y[i] - wy + ny * o)));
          }
        }
      }
    }
    const make = (index: number[], mat: THREE.Material) => {
      if (!index.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      group.add(m);
    };
    make(top, this.surface);
    make(side, this.verge);
    if (posts.length) {
      const im = new THREE.InstancedMesh(this.post.geometry, this.post.material, posts.length);
      posts.forEach((m, i) => im.setMatrixAt(i, m));
      group.add(im);
    }
    return group;
  }

  static disposeChunk(group: THREE.Object3D): void {
    group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      else if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }

  /** Unit vector to the right of the road, plus how much to widen it on a corner. */
  private normal(i: number): [number, number, number] {
    const { x, y, n } = this.course;
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const h1 = Math.atan2(y[i] - y[a], x[i] - x[a]);
    const h2 = Math.atan2(y[b] - y[i], x[b] - x[i]);
    if (i === a) return [Math.sin(h2), -Math.cos(h2), 1];
    const turn = Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1));
    if (i === b || Math.abs(turn) > 2) return [Math.sin(h1), -Math.cos(h1), 1];
    const h = h1 + turn / 2;
    return [Math.sin(h), -Math.cos(h), Math.min(1.5, 1 / Math.cos(turn / 2))];
  }
}

function distanceToSegment(c: Course, i: number, j: number): number {
  const e = Math.min(c.n - 1, j + 1);
  const dx = c.x[e] - c.x[j];
  const dy = c.y[e] - c.y[j];
  const f = Math.min(1, Math.max(0, ((c.x[i] - c.x[j]) * dx + (c.y[i] - c.y[j]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(c.x[i] - c.x[j] - f * dx, c.y[i] - c.y[j] - f * dy);
}

/* ---------- signs ---------- */

function textBoard(text: string, bg: string, fg: string, w: number, h: number): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = Math.round((1024 * h) / w);
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, c.width, c.height);
  let size = c.height * 0.6;
  g.font = `700 ${size}px "Segoe UI", sans-serif`;
  const width = g.measureText(text).width;
  if (width > c.width * 0.92) size *= (c.width * 0.92) / width;
  g.font = `700 ${size}px "Segoe UI", sans-serif`;
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height * 0.53);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t }));
}

export interface Sign { d: number; object: THREE.Group }

/** Arches over the road for the start, finish and segments, read by riders coming towards them. */
export function buildArches(course: Course, segments: Segment[]): Sign[] {
  const metal = new THREE.MeshLambertMaterial({ color: 0xdfe5e8 });
  const arch = (d: number, text: string, bg: string, fg = '#ffffff'): Sign => {
    const group = new THREE.Group();
    const p = course.centre(d);
    group.userData = { wx: p.x, wy: p.y };
    const inner = new THREE.Group();
    inner.position.y = p.z;
    inner.rotation.y = course.segmentHeading(d);
    for (const z of [-5.2, 5.2]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.35, 6.4, 0.35), metal);
      leg.position.set(0, 3, z);
      leg.castShadow = true;
      inner.add(leg);
    }
    const board = textBoard(text, bg, fg, 10.8, 1.35);
    board.position.set(-0.2, 5.8, 0);
    board.rotation.y = -Math.PI / 2;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.45, 10.9), metal);
    back.position.set(0, 5.8, 0);
    inner.add(board, back);
    group.add(inner);
    return { d, object: group };
  };
  const signs = [arch(Math.min(40, course.lapLength / 4), course.isLoop ? 'START  /  LAP' : 'START', '#12343b')];
  if (!course.isLoop) signs.push(arch(course.lapLength - 5, 'FINISH', '#12343b'));
  for (const s of segments) {
    const bg = s.kind === 'climb' ? '#c0452c' : '#1f7a4d';
    signs.push(arch(s.start, s.name.toUpperCase(), bg), arch(s.end, s.kind === 'climb' ? 'SUMMIT' : 'SPRINT FINISH', bg));
  }
  return signs;
}
