import * as THREE from 'three';

/** Builds one drawable shape out of many coloured walls, beams and roofs, so that a whole landmark costs one draw. */

export type Point = [x: number, y: number]; // metres east and north
type V = THREE.Vector3;

export const paint = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

export class Solid {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly panes: number[] = [];

  get empty(): boolean { return !this.pos.length; }

  private triangle(a: V, b: V, c: V, n: V, color: THREE.Color, uv: number[], panes: number): void {
    for (const p of [a, b, c]) {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(n.x, n.y, n.z);
      this.col.push(color.r, color.g, color.b);
      this.panes.push(panes);
    }
    this.uv.push(...uv);
  }

  /** Corners go round anticlockwise as seen from outside, starting low. `panes` is how much of a wall is windows, 0 to 1. */
  quad(a: V, b: V, c: V, d: V, color: THREE.Color, panes = 0, along = 0): void {
    const n = b.clone().sub(a).cross(d.clone().sub(a));
    if (n.lengthSq() < 1e-9) n.copy(c.clone().sub(b).cross(a.clone().sub(b)));
    n.normalize();
    const w = a.distanceTo(b);
    this.triangle(a, b, c, n, color, [along, 0, along + w, 0, along + w, c.y - b.y], panes);
    this.triangle(a, c, d, n, color, [along, 0, along + w, c.y - b.y, along, d.y - a.y], panes);
  }

  /** A ready-made three.js shape, moved into place. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.Color): void {
    const flat = g.index ? g.toNonIndexed() : g;
    flat.applyMatrix4(m);
    const p = flat.attributes.position;
    const n = flat.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(color.r, color.g, color.b);
      this.uv.push(0, 0);
      this.panes.push(0);
    }
  }

  /** A box standing at x, y from `low` to `high`, `long` metres along `turn` and `wide` across it. */
  box(x: number, y: number, low: number, high: number, long: number, wide: number, turn: number, color: THREE.Color, panes = 0): void {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    this.prism([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]): Point =>
      [x + (a * long * c - b * wide * s) / 2, y + (a * long * s + b * wide * c) / 2]), low, high, color, { panes });
  }

  /** Walls around an outline that goes round anticlockwise, with a flat top or, given a `rise`, a roof that slopes in by `run` metres. */
  prism(outline: Point[], low: number, high: number, color: THREE.Color,
    o: { panes?: number; roof?: THREE.Color; rise?: number; run?: number } = {}): void {
    const { panes = 0, roof = color, rise = 0, run = 0 } = o;
    const at = (p: Point, h: number) => new THREE.Vector3(p[0], h, -p[1]);
    let along = 0;
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];
      this.quad(at(p, low), at(q, low), at(q, high), at(p, high), color, panes, along);
      along += Math.hypot(q[0] - p[0], q[1] - p[1]);
    });
    let top = outline;
    if (rise > 0) {
      top = inset(outline, run);
      const eaves = inset(outline, -0.5);
      outline.forEach((_, i) => {
        const j = (i + 1) % outline.length;
        this.quad(at(eaves[i], high - 0.2), at(eaves[j], high - 0.2), at(top[j], high + rise), at(top[i], high + rise), roof);
      });
    }
    const flat = top.map((p) => new THREE.Vector2(p[0], p[1]));
    const up = new THREE.Vector3(0, 1, 0);
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      const [p, q, r] = [a, b, c].map((k) => at(top[k], high + rise));
      this.triangle(p, q, r, up, roof, [0, 0, 0, 0, 0, 0], 0);
    }
  }

  /** A square beam from one point to another. */
  beam(a: V, b: V, wide: number, color: THREE.Color, tall = wide): void {
    const d = b.clone().sub(a);
    const long = d.length();
    if (long < 0.01) return;
    d.divideScalar(long);
    const side = Math.abs(d.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(-d.z, 0, d.x).normalize();
    const up = side.clone().cross(d).normalize();
    this.add(new THREE.BoxGeometry(long, tall, wide),
      new THREE.Matrix4().makeBasis(d, up, side).setPosition(a.clone().add(b).multiplyScalar(0.5)), color);
  }

  /** A shape turned on a lathe: pairs of radius and height, standing at x, y. */
  turned(x: number, y: number, base: number, profile: [radius: number, height: number][], color: THREE.Color, sides = 20): void {
    this.add(new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), sides),
      new THREE.Matrix4().setPosition(x, base, -y), color);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('panes', new THREE.Float32BufferAttribute(this.panes, 1));
    return g;
  }
}

/** Moves the walls of an anticlockwise outline inwards by `by` metres, or outwards when negative. */
export function inset(outline: Point[], by: number): Point[] {
  const n = outline.length;
  return outline.map((p, i) => {
    const a = outline[(i + n - 1) % n];
    const b = outline[(i + 1) % n];
    const u = [p[0] - a[0], p[1] - a[1]];
    const v = [b[0] - p[0], b[1] - p[1]];
    const lu = Math.hypot(u[0], u[1]) || 1;
    const lv = Math.hypot(v[0], v[1]) || 1;
    // Inwards from both walls that meet here; short walls limit how far the corner may go.
    const x = -u[1] / lu - v[1] / lv;
    const y = u[0] / lu + v[0] / lv;
    const k = Math.min(1.6, 2 / Math.max(0.3, x * x + y * y));
    const reach = by > 0 ? Math.min(by, lu * 0.45, lv * 0.45) : by;
    return [p[0] + x * k * reach, p[1] + y * k * reach];
  });
}

export const area = (outline: Point[]) => outline.reduce((sum, p, i) => {
  const q = outline[(i + 1) % outline.length];
  return sum + (p[0] * q[1] - q[0] * p[1]) / 2;
}, 0);

export const middle = (outline: Point[]): Point =>
  [outline.reduce((s, p) => s + p[0], 0) / outline.length, outline.reduce((s, p) => s + p[1], 0) / outline.length];
