import * as THREE from 'three';
import { Course } from '../../../shared/course';
import { Ground } from '../ground';
import { snowcapped } from '../season';
import { area, middle, type Point, Solid } from '../solid';
import { facade, tall } from './facade';

const NEAR = 8500; // metres from the road beyond which a landmark is left out

/** A point `h` metres high, `x` metres east and `y` north, the way three.js wants it. */
export const v = (x: number, h: number, y: number) => new THREE.Vector3(x, h, -y);

/** Whole numbers from the file, back to longitude and latitude. */
export function unpack(list: number[]): Point[] {
  let [x, y] = list;
  const out: Point[] = [[x / 1e5, y / 1e5]];
  for (let i = 2; i < list.length; i += 2) out.push([(x += list[i]) / 1e5, (y += list[i + 1]) / 1e5]);
  return out;
}

/** What a landmark is drawn into: plain shapes, walls with windows, and the way to measure from its origin. */
export interface Drawing { solid: Solid; walls: Solid; local: (p: Point) => Point }

/** The land around one course, and the ways to put a landmark on it. */
export class Site {
  /** Each is placed by the world like a tile. */
  readonly groups: THREE.Group[] = [];
  readonly road: Point[] = [];
  readonly wire = new THREE.LineBasicMaterial({ color: 0x24282b });
  private readonly plain = tall(snowcapped(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }),
    0.95));
  private readonly walls = facade();

  constructor(readonly course: Course, readonly ground: Ground) {
    const every = Math.max(1, Math.round(150 / course.step));
    for (let i = 0; i < course.n; i += every) this.road.push([course.x[i], course.y[i]]);
  }

  at(lon: number, lat: number): Point { return this.course.fromLonLat(lon, lat) as Point; }

  local(list: number[]): Point[] { return unpack(list).map(([lon, lat]) => this.at(lon, lat)); }

  near([x, y]: Point, reach = NEAR): boolean { return this.road.some((p) => Math.hypot(p[0] - x, p[1] - y) < reach); }

  height([x, y]: Point): number { return this.ground.sample(x, y).height; }

  /**
   * Opens a few gaps in the trees through which riders heading for a landmark can see it, from up to `reach` metres away.
   * Roadside trees would hide almost everything otherwise.
   */
  glimpse(p: Point, reach: number, spots = 4): void {
    const { course } = this;
    const from: Point[] = [];
    for (let d = 0; d < course.lapLength; d += 15) {
      if (course.gapAt(Math.floor(d / course.step))) continue; // between two separate roads
      const c = course.centre(d);
      const away = Math.hypot(p[0] - c.x, p[1] - c.y);
      if (away > reach || away < 20) continue;
      const h = course.segmentHeading(d);
      const ahead = ((p[0] - c.x) * Math.cos(h) + (p[1] - c.y) * Math.sin(h)) / away;
      if ((course.endless ? Math.abs(ahead) : ahead) > 0.77) from.push([c.x, c.y]);
    }
    for (let k = 0; k < Math.min(spots, from.length); k++) {
      const [x, y] = from[Math.floor(((k + 0.5) / spots) * from.length)];
      const away = Math.hypot(p[0] - x, p[1] - y);
      for (let t = 12; t < Math.min(away, 190); t += 12) this.ground.clear([x + ((p[0] - x) * t) / away, y + ((p[1] - y) * t) / away],
        9 + t * 0.09);
    }
  }

  /** The lowest and highest ground under an outline. */
  under(outline: Point[]): [number, number] {
    const h = outline.map((p) => this.height(p));
    return [Math.min(...h), Math.max(...h)];
  }

  /** Puts shapes into the world around `origin`, near which they were drawn, and stops drawing them beyond `reach` metres. */
  place(origin: Point, reach: number, draw: (o: Drawing) => void, extra: THREE.Object3D[] = []): THREE.Group {
    const solid = new Solid();
    const walls = new Solid();
    draw({ solid, walls, local: (p) => [p[0] - origin[0], p[1] - origin[1]] });
    const group = new THREE.Group();
    group.userData = { wx: origin[0], wy: origin[1], reach };
    for (const [s, m] of [[solid, this.plain], [walls, this.walls]] as const) {
      if (s.empty) continue;
      const mesh = new THREE.Mesh(s.geometry(), m);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (extra.length) group.add(...extra);
    this.groups.push(group);
    return group;
  }

  /** The same outline, moved straight back from the road until all of it stands `gap` metres clear. */
  beside(outline: Point[], gap: number): Point[] {
    const [ux, uy] = this.facing(middle(outline));
    let out = outline;
    for (let k = 0; k < 40 && out.some((p) => this.ground.sample(...p).roadDistance < gap); k++) out = out.map(([x, y]): Point =>
      [x - ux, y - uy]);
    return out;
  }

  /** A plain building on its real outline. */
  building(to: Solid, local: (p: Point) => Point, outline: Point[], height: number, wall: THREE.Color, roof: THREE.Color, panes: number,
    rise: number): number {
    const [low, high] = this.under(outline);
    to.prism(outline.map(local), low - 4, high + height, wall, { panes, roof, rise, run: 4 });
    this.ground.clear(middle(outline), Math.sqrt(Math.abs(area(outline))) * 0.8 + 3);
    return high + height;
  }

  /** The way from a spot to the nearest road, as a unit step. */
  facing([x, y]: Point): Point {
    const e = 3;
    const at = (dx: number, dy: number) => this.ground.sample(x + dx, y + dy).roadDistance;
    const [gx, gy] = [at(-e, 0) - at(e, 0), at(0, -e) - at(0, e)];
    const l = Math.hypot(gx, gy);
    return l > 0.01 ? [gx / l, gy / l] : [1, 0];
  }

  dispose(): void {
    for (const g of this.groups) {
      g.traverse((o) => { if (o instanceof THREE.Mesh
        || o instanceof THREE.LineSegments) (o.geometry as THREE.BufferGeometry).dispose(); });
    }
    for (const m of [this.plain, this.walls, this.wire]) m.dispose();
  }
}
