import * as THREE from 'three';
import type { Course } from '../../shared/course';
import type { Eyeline } from './eyeline';
import { Forest } from './forest';
import { Grass } from './grass';
import { Ground } from './ground';
import { FAR_TILE, type GridSpot, type HeightGrid, landGeometry, landMaterial, readGrid, THEMES, TILE } from './land';
import { Landmarks } from './landmarks';
import type { WorldAssets } from './loading';
import { HALF, Road, vergeHeight } from './road';
import { type Drive, pavedBy, Roadside } from './roadside';
import type { Placed, Shown } from './shown';
import { ORDER } from './sky';
import type { Tree } from './treeModels';
import { archMaker, type ArchMaker, buildArches, dropArch, segmentArches, type Sign, Village } from './village';
import { Water } from './water';

const VIEW_TILES = 6;
const VIEW = 1650;
const FAR_VIEW = 9000;
const ROAD_AHEAD = 1500;
const CLEAR = 25; // metres from a junction to the nearest arch
const TREE = 2.2; // metres from its trunk that a tree's branches mostly reach

interface Tile {
  group: THREE.Group;
  cells: number;
  planted: boolean;
  grid: HeightGrid;
  trees: Tree[];
  drives: Drive[];
  strip: THREE.Mesh | null;
}
interface Wanted { id: string; tx: number; ty: number; dist: number }

/** Squares of land around a point whose middle is closer than `reach`, nearest first. */
function squares(x: number, y: number, size: number, span: number, reach: number): Wanted[] {
  const [cx, cy] = [Math.floor(x / size), Math.floor(y / size)];
  const wanted: Wanted[] = [];
  for (let tx = cx - span; tx <= cx + span; tx++) {
    for (let ty = cy - span; ty <= cy + span; ty++) {
      const dist = Math.hypot((tx + 0.5) * size - x, (ty + 0.5) * size - y);
      if (dist < reach) wanted.push({ id: `${tx},${ty}`, tx, ty, dist });
    }
  }
  return wanted.toSorted((a, b) => a.dist - b.dist);
}

/** The land, the road and all that stands on them, built around the rider as they go. */
export class Scenery {
  /** Everything placed by world coordinates. */
  readonly moving = new THREE.Group();
  readonly ground: Ground;
  readonly forest: Forest;
  readonly grass: Grass;
  readonly water: Water;
  readonly landmarks: Landmarks | null;
  private readonly road: Road;
  private readonly village: Village;
  private readonly roadside: Roadside;
  private readonly landNear: THREE.Material;
  private readonly landFar: THREE.Material;
  private readonly paved = new Set<number>();
  private readonly signs: Sign[];
  /** On connected roads arches are put up as the way ahead becomes known. */
  private readonly arches: { make: ArchMaker; up: Map<string, Sign> } | null;
  private readonly tiles = new Map<string, Tile>();
  private readonly farTiles = new Map<string, THREE.Mesh>();
  private readonly roads = new Map<number, THREE.Group>();

  /** `stale` is called when something that throws a shadow was added close by. */
  constructor(private readonly course: Course, session: Shown, assets: WorldAssets, renderer: THREE.WebGLRenderer, grass: number,
    private readonly stale: () => void) {
    const { surface: t } = assets;
    const theme = THEMES[course.file.theme] ?? THEMES.adirondack;
    this.ground = new Ground(course, assets.land);
    // Before anything is planted, because they keep their sites clear.
    this.landmarks = assets.landmarks && new Landmarks(course, this.ground, assets.landmarks);
    if (this.landmarks?.groups.length) this.moving.add(...this.landmarks.groups);
    const land = {
      grass: t.grass, grassN: t['grass-normal'], litter: t.litter, litterN: t['litter-normal'], rock: t.rock, rockN: t['rock-normal'],
      rough: t.rough, gravel: t.gravel, noise: t.noise,
    };
    const runs = this.landmarks?.runs ?? null;
    this.landNear = landMaterial(land, theme, false, runs);
    this.landFar = landMaterial(land, theme, true, runs);
    this.road = new Road(course, this.ground, {
      asphalt: t.asphalt, asphaltN: t['asphalt-normal'], wear: t.roadwear, gravel: t.gravel, gravelN: t['gravel-normal'],
      grass: t.grass, noise: t.noise, rough: t['rough-road'],
    }, theme.grass);
    this.forest = new Forest(assets.forest, this.ground, theme.conifers, renderer);
    this.village = new Village(course, this.ground);
    this.roadside = new Roadside(course, this.ground, t.gravel, t.noise);
    this.grass = new Grass(grass, theme.grass, theme.dry, (x, y) => {
      const [tx, ty] = [Math.floor(x / TILE), Math.floor(y / TILE)];
      const have = this.tiles.get(`${tx},${ty}`);
      return have ? { grid: have.grid, ox: tx * TILE, oy: ty * TILE } : null;
    }, this.paved);
    this.water = new Water(this.ground.lakes, t.ripples);
    this.moving.add(this.forest.near, this.grass.mesh, ...this.water.meshes.map((m) => m.mesh));
    this.arches = course.endless ? { make: archMaker(), up: new Map() } : null;
    this.signs = this.arches ? [] : buildArches(course, session.timer.segments, { start: session.start, finish: session.line });
    for (const sign of this.signs) this.moving.add(sign.object);
  }

  /** A little of everything, so that nearly every material is there to be made ready. */
  sample(session: Shown): void {
    const p = session.course.centre(session.distance);
    this.streamTiles(p.x, p.y, 1);
    this.streamFar(p.x, p.y, 1);
    this.streamRoad(session, 1);
  }

  /** Build everything in view at once, for the start of a ride. */
  preload(session: Shown): void {
    const p = session.course.centre(session.distance);
    while (this.streamTiles(p.x, p.y, 1000)) { /* until nothing is missing */ }
    this.streamFar(p.x, p.y, Infinity);
    this.streamRoad(session, Infinity);
    this.putUpArches(session);
  }

  /** Builds a bit of what came into view, spread over the frames. */
  stream(session: Shown, me: Placed, frame: number): void {
    if (frame % 4 === 0) this.streamTiles(me.x, me.y, 1);
    if (frame % 4 === 2) this.streamFar(me.x, me.y, 1);
    if (frame % 4 === 3) this.streamRoad(session, 1);
    if (frame % 40 === 20) this.putUpArches(session);
  }

  tick(seconds: number): void { for (const x of [this.forest, this.grass, this.water]) x.tick(seconds); }

  /** Chooses the trees, grass and lakes to draw around `near` and moves everything to its place around the rider. */
  show(me: Placed, near: { x: number; y: number }, eyeline: Eyeline, fromAbove: boolean): void {
    this.forest.gather(near.x, near.y, this.nearTrees(near.x, near.y), eyeline, fromAbove);
    this.grass.gather(near.x, near.y, eyeline);
    this.water.show(me.x, me.y);
    this.landmarks?.show(me);
    for (const o of this.moving.children) o.position.set(o.userData.wx - me.x, -me.z, -(o.userData.wy - me.y));
    for (const { object: o } of this.arches?.up.values() ?? this.signs) o.visible = Math.hypot(o.position.x, o.position.z) < 900;
  }

  /** Height of the ground as drawn, also beside the road. */
  groundAt(x: number, y: number): number {
    const g = this.ground.sample(x, y);
    return Math.max(g.height, this.road.heightAt(x, y) ?? -1e4,
      g.roadDistance < HALF + 5 ? vergeHeight(g.roadHeight, Math.max(HALF, g.roadDistance)) : -1e4);
  }

  /** Whether trees stand between two places near the rider. Heights are above sea level. */
  hidden(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): boolean {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const long = dx * dx + dy * dy || 1;
    for (const trees of this.nearTrees(to.x, to.y)) {
      for (const t of trees) {
        const f = ((t.x - from.x) * dx + (t.y - from.y) * dy) / long;
        if (f < 0 || f > 1 || Math.hypot(from.x + f * dx - t.x, from.y + f * dy - t.y) > TREE * t.scale) continue;
        if (from.z + f * (to.z - from.z) < t.z + 14 * t.scale * t.tall) return true;
      }
    }
    return false;
  }

  /** Where a rider is, `lane` metres to their own right of the middle. `way` turns them round to the left. */
  place(ridden: Course, d: number, lane: number, way = 1): Placed {
    const course = this.course.endless ? ridden : this.course; // as drawn
    const a = course.lane(d - 0.6, lane * way);
    const b = course.lane(d + 0.6, lane * way);
    for (const p of [a, b]) p.z = this.road.heightAt(p.x, p.y) ?? p.z;
    const run = Math.hypot(b.x - a.x, b.y - a.y);
    return {
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 - 0.02,
      heading: (run > 0.02 ? Math.atan2(b.y - a.y, b.x - a.x) : course.segmentHeading(d)) + (Math.PI * (1 - way)) / 2,
      pitch: way * Math.atan2(b.z - a.z, Math.max(run, 0.8)),
    };
  }

  private *nearTrees(x: number, y: number): Iterable<Tree[]> {
    const cx = Math.floor(x / TILE);
    const cy = Math.floor(y / TILE);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const t = this.tiles.get(`${cx + i},${cy + j}`);
        if (t) yield t.trees;
      }
    }
  }

  /** Builds up to `budget` tiles, nearest first. Returns how many it built. */
  private streamTiles(x: number, y: number, budget: number): number {
    const wanted = squares(x, y, TILE, VIEW_TILES, VIEW + TILE * 0.3);
    const keep = new Set(wanted.map((w) => w.id));
    for (const id of this.tiles.keys()) if (!keep.has(id)) this.dropTile(id);
    let built = 0;
    for (const w of wanted) {
      if (built >= budget) break;
      if (!this.buildTile(w)) continue;
      if (w.dist < 2 * TILE) this.stale();
      built++;
    }
    return built;
  }

  /** Brings one tile to the detail its distance asks for. Returns false when it already had it. */
  private buildTile({ id, tx, ty, dist }: Wanted): boolean {
    const cells = dist < 480 ? 64 : dist < 900 ? 24 : 12;
    const planted = dist < 1250;
    const have = this.tiles.get(id);
    // Never rebuild just to lose detail; tiles go when they leave the view.
    if (have && have.cells >= cells && (have.planted || !planted)) return false;
    const [ox, oy] = [tx * TILE, ty * TILE];
    const { geometry, grid } = landGeometry(this.ground, ox, oy, TILE, cells);
    const land = new THREE.Mesh(geometry, this.landNear);
    land.renderOrder = ORDER.land;
    land.receiveShadow = true;
    const tile = have ?? { group: new THREE.Group(), cells, planted: false, grid, trees: [], drives: [], strip: null };
    if (have) {
      this.swapLand(have, land);
      Object.assign(have, { cells, grid });
      if (cells === 64) this.grass.clear();
    } else {
      tile.group.add(land);
      tile.group.userData = { wx: ox, wy: oy };
      this.tiles.set(id, tile);
      this.moving.add(tile.group);
    }
    if (planted && !tile.planted) this.plant(tile, ox, oy);
    this.layDrives(tile, ox, oy);
    return true;
  }

  /** Only the land changes when a tile gains detail; its trees stay as they are. */
  private swapLand({ group }: Tile, land: THREE.Mesh): void {
    const old = group.children[0] as THREE.Mesh;
    old.geometry.dispose();
    group.remove(old);
    group.children.unshift(land);
    land.parent = group;
  }

  /** Puts houses, driveways and trees on a tile. */
  private plant(tile: Tile, ox: number, oy: number): void {
    const homes = this.village.settle(ox, oy, TILE);
    tile.drives = homes.map((h) => this.roadside.driveway(h)).filter((d) => d !== null);
    for (const d of tile.drives) for (const k of pavedBy(d)) this.paved.add(k);
    tile.trees = this.forest.plant(ox, oy, TILE).filter((t) => homes.every((h) => Math.hypot(h.x - t.x, h.y - t.y) > 15)
      && tile.drives.every((d) => d.every((p) => Math.hypot(p.x - t.x, p.y - t.y) > 4)));
    const pictures = this.forest.far.mesh(tile.trees, ox, oy, TILE);
    if (pictures) tile.group.add(pictures);
    for (const o of this.village.build(homes, ox, oy)) tile.group.add(o);
    for (const o of this.roadside.yards(tile.drives, this.paved, ox, oy)) tile.group.add(o);
    tile.planted = true;
  }

  /** Driveways lie on the land exactly as drawn, so they are laid again whenever a tile gains detail. */
  private layDrives(tile: Tile, ox: number, oy: number): void {
    if (tile.strip) { tile.group.remove(tile.strip); tile.strip.geometry.dispose(); }
    const at: GridSpot = [0, 0, 0, 0, 0];
    tile.strip = tile.cells < 64 ? null : this.roadside.drives(tile.drives, ox, oy, (x, y) => {
      const inside = x >= ox && y >= oy && x <= ox + TILE && y <= oy + TILE;
      if (inside) readGrid(tile.grid, x - ox, y - oy, at);
      else { const g = this.ground.sample(x, y); at[0] = g.height; at[1] = g.roadDistance; at[3] = g.roadHeight; }
      return Math.max(at[0], at[1] < HALF + 5 ? vergeHeight(at[3], Math.max(HALF, at[1])) : -1e4);
    });
    if (tile.strip) tile.group.add(tile.strip);
  }

  private dropTile(id: string): void {
    const { group } = this.tiles.get(id)!;
    this.moving.remove(group);
    release(group);
    this.tiles.delete(id);
  }

  /** The hills beyond the near tiles, out to the skyline. */
  private streamFar(x: number, y: number, budget: number): void {
    const wanted = squares(x, y, FAR_TILE, Math.ceil(FAR_VIEW / FAR_TILE), FAR_VIEW);
    const keep = new Set(wanted.map((w) => w.id));
    for (const [id, m] of this.farTiles) {
      if (keep.has(id)) continue;
      this.moving.remove(m);
      m.geometry.dispose();
      this.farTiles.delete(id);
    }
    for (const w of wanted) {
      if (this.farTiles.has(w.id)) continue;
      if (budget-- <= 0) break;
      const ox = w.tx * FAR_TILE;
      const oy = w.ty * FAR_TILE;
      const m = new THREE.Mesh(landGeometry(this.ground, ox, oy, FAR_TILE, w.dist < 5200 ? 24 : 12, 3).geometry, this.landFar);
      m.renderOrder = ORDER.farLand;
      m.userData = { wx: ox, wy: oy };
      this.farTiles.set(w.id, m);
      this.moving.add(m);
    }
  }

  /** The road ahead, piece by piece. */
  private streamRoad(session: Shown, budget: number): void {
    const lap = this.course.lapDistance(session.distance);
    const p = session.course.centre(session.distance);
    const wanted = this.piecesNear(p, lap);
    for (const [c, g] of this.roads) {
      if (wanted.has(c)) continue;
      this.moving.remove(g);
      release(g);
      this.roads.delete(c);
    }
    for (const [c] of [...wanted].sort((a, b) => a[1] - b[1])) {
      if (this.roads.has(c)) continue;
      if (budget-- <= 0) break;
      const g = this.pieceOfRoad(c);
      this.roads.set(c, g);
      this.moving.add(g);
      this.stale();
    }
  }

  /** The pieces of road to draw, with their order. */
  private piecesNear(p: { x: number; y: number }, lap: number): Map<number, number> {
    const { course } = this;
    // On one course the nearest pieces are those next along it; among connected roads, those nearest you.
    const wanted = new Map<number, number>();
    for (let c = 0; c < this.road.count; c++) {
      const mid = this.road.middle(c);
      const off = Math.hypot(mid.x - p.x, mid.y - p.y);
      if (course.endless) {
        if (off < ROAD_AHEAD) wanted.set(c, off);
        continue;
      }
      const { from, to } = this.road.piece(c)!;
      let ahead = from * course.step - lap;
      const order = Math.abs(ahead);
      if (course.isLoop && ahead < -course.lapLength / 2) ahead += course.lapLength;
      // Nearby road counts even when it belongs to another part of the course.
      if (off < ROAD_AHEAD || (ahead > -(to - from) * course.step && ahead < 400)) wanted.set(c, order);
    }
    return wanted;
  }

  /** One piece of road with what stands along it. */
  private pieceOfRoad(c: number): THREE.Group {
    const g = this.road.chunk(c);
    const piece = this.road.piece(c);
    const { wx, wy } = g.userData;
    if (piece) {
      const hidden = (i: number) => this.road.isRepeated(i);
      for (const o of this.village.power(piece.from, piece.to, wx, wy, hidden)) g.add(o);
      for (const o of this.roadside.along(piece.from, piece.to, wx, wy, hidden)) g.add(o);
    }
    // No grass through the tarmac of a junction.
    for (const r of (g.userData.rim ?? []) as { x: number; y: number }[]) {
      const steps = Math.ceil(Math.hypot(r.x - wx, r.y - wy) / 0.7);
      const line = Array.from({ length: steps }, (_, i) => ({ x: wx + ((r.x - wx) * i) / steps, y: wy + ((r.y - wy) * i) / steps }));
      for (const k of pavedBy(line)) this.paved.add(k);
    }
    if (!piece) this.grass.clear();
    return g;
  }

  /** Arches for the climbs and sprints on the way ahead. Those behind come down once out of sight. */
  private putUpArches({ course, trail, distance, timer }: Shown): void {
    if (!this.arches || !trail) return;
    const { make, up } = this.arches;
    const p = course.centre(distance);
    for (const s of timer.segments) {
      for (const [i, { d: line, text, color }] of segmentArches(s).entries()) {
        // Never in the middle of a junction, where other roads would run into it.
        const [near] = line < CLEAR ? [0] : trail.junctions(line - CLEAR, line + CLEAR);
        const d = near === undefined ? line : near + (i ? -CLEAR : CLEAR);
        const at = course.centre(d);
        const key = `${s.id} ${text}`;
        if (up.has(key) || Math.abs(d - distance) > 1500 || Math.hypot(at.x - p.x, at.y - p.y) > 950) continue;
        const sign = make(course, d, text, color);
        up.set(key, sign);
        this.moving.add(sign.object);
        this.stale();
      }
    }
    for (const [key, sign] of up) {
      if (Math.hypot(sign.object.userData.wx - p.x, sign.object.userData.wy - p.y) < 1200) continue;
      this.moving.remove(sign.object);
      dropArch(sign);
      up.delete(key);
    }
  }

  dispose(): void {
    for (const id of [...this.tiles.keys()]) this.dropTile(id);
    for (const g of this.roads.values()) release(g);
    for (const m of this.farTiles.values()) m.geometry.dispose();
    this.landmarks?.dispose();
    this.forest.dispose();
    this.grass.dispose();
  }
}

/** Frees what a tile or piece of road made for itself, not the shapes it shares. */
function release(group: THREE.Object3D): void {
  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) o.dispose();
    else if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
}
