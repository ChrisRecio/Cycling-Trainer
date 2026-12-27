import * as THREE from 'three';
import type { Settings } from '../../shared/api';
import { type BikeId, botBike } from '../../shared/bikes';
import type { Course } from '../../shared/course';
import { drawnLook, HAIRS, HELMETS, JERSEYS, SKINS } from '../../shared/riderLook';
import type { Season } from '../../shared/timeOfYear';
import type { RideSession } from '../../shared/session';
import type { Weather } from '../../shared/weather';
import { loadPack, loadTexture, packAgain, unpack } from './assets';
import { bikeGeometry, hasAeroBars, WHEEL_R, WHEELS } from './bike';
import { Cyclist, loadRiders, type CyclistLook, type RiderAssets } from './cyclist';
import { Eyeline } from './eyeline';
import { Forest, loadForest, type ForestAssets, type Tree } from './forest';
import { Grass } from './grass';
import { Ground, type HeightModel } from './ground';
import { FAR_TILE, type GridSpot, type HeightGrid, landGeometry, landMaterial, readGrid, THEMES, TILE } from './land';
import { type LandmarkData, Landmarks } from './landmarks';
import { levelled } from './level';
import { hash } from './noise';
import { GpuClock } from './gpuClock';
import { Mirror } from './mirror';
import { Pace, type Quality, STEPS } from './pace';
import { Leaves, Pollen, Snow, Spray } from './particles';
import { Post } from './post';
import { Rain } from './rain';
import { HALF, Road, vergeHeight } from './road';
import { type Drive, pavedBy, Roadside } from './roadside';
import { installSnow, look, setSeason } from './season';
import { MOVING, Shade } from './shade';
import { haze, installHaze, light, ORDER, setWeather, Sky } from './sky';
import { fitShadow, installSunlight, worldAt } from './sunlight';
import { archMaker, type ArchMaker, buildArches, dropArch, segmentArches, type Sign, Village } from './village';
import { shadersReady } from './warm';
import { Water } from './water';

const FOV = 55; // degrees, up and down
const VIEW_TILES = 6;
const VIEW = 1650;
const FAR_VIEW = 9000;
const ROAD_AHEAD = 1500;
/** Metres right of the centre line where you ride. */
export const LANE = 1.6;
const CLEAR = 25; // metres from a junction to the nearest arch
const TREE = 2.2; // metres from its trunk that a tree's branches mostly reach
const SHADOW_REACH = 85; // metres each side of a point ahead of the rider
const SHADOW_SLIDE = 5; // metres that point may move before the shadows are drawn anew around it

export type View = 'chase' | 'rider' | 'side' | 'high';
const VIEWS: View[] = ['chase', 'rider', 'side', 'high'];

export type Detail = 'full' | 'light';
const DETAIL = {
  full: { samples: 4, soft: true, contact: true, mirror: true, air: true, shadow: 4096, grass: 9, ratio: 2 },
  light: { samples: 2, soft: false, contact: false, mirror: false, air: false, shadow: 2048, grass: 3, ratio: 1 },
};

/** What the world needs to know of a ride. A replay has this too. */
export type Shown = Pick<RideSession, 'course' | 'trail' | 'distance' | 'dir' | 'speed' | 'time' | 'running' | 'start' | 'line'>
  & { input: Pick<RideSession['input'], 'power' | 'cadence'>; timer: Pick<RideSession['timer'], 'segments'>; bots: RideSession['bots']; ghost: RideSession['ghost'] };

export interface Placed { x: number; y: number; z: number; heading: number; pitch: number }

/** Where a camera stands and what it looks at, in metres from the rider: east, up and south. */
export interface Shot { eye: THREE.Vector3; look: THREE.Vector3; fov: number }
/** Films a replay. It answers with a shot of its own, or with one of the usual views. */
export interface Director { aim(rider: Placed, world: World): Shot | View }

const SURFACES = ['grass', 'grass-normal', 'litter', 'litter-normal', 'rock', 'rock-normal', 'asphalt', 'asphalt-normal', 'gravel', 'gravel-normal', 'roadwear', 'noise', 'ripples', 'rough', 'rough-road', 'clouds', 'clouds-low', 'clouds-grey'] as const;
const PICTURES = new Set<string>(['grass', 'litter', 'rock', 'asphalt', 'gravel']); // colours; the rest are data

export interface WorldAssets { riders: RiderAssets; forest: ForestAssets; surface: Record<(typeof SURFACES)[number], THREE.Texture>; land: HeightModel | null; landmarks: LandmarkData | null; unpacked: Promise<void> }

let landmarks: Promise<LandmarkData | null> | null = null;
let shared: Promise<Omit<WorldAssets, 'land' | 'landmarks' | 'unpacked'>> | null = null;

/** The parts that every course needs. */
function loadShared(): NonNullable<typeof shared> {
  shared ??= Promise.all([
    loadRiders(), loadForest((n, color) => loadTexture(n, { color })),
    Promise.all(SURFACES.map((n) => loadTexture(n, { color: PICTURES.has(n), repeat: !n.startsWith('clouds'), anisotropy: 12 }))),
  ]).then(([riders, forest, list]) => ({
    riders, forest, surface: Object.fromEntries(SURFACES.map((n, i) => [n, list[i]])) as WorldAssets['surface'],
  }));
  shared.catch(() => { shared = null; });
  return shared;
}

/** Reads what every course needs and builds the bikes while there is nothing else to do, so that a ride starts sooner. */
export function loadAhead(bikes: BikeId[]): void {
  const idle = () => new Promise<void>((done) => { requestIdleCallback(() => done(), { timeout: 5000 }); });
  const work = async () => {
    await idle();
    await loadShared();
    for (const id of new Set(bikes)) {
      await idle();
      bikeGeometry(id);
    }
  };
  work().catch(() => { /* the ride tries again, and says so */ });
}

/** Reads everything the ride draws. The big parts are kept for the next ride. */
export async function loadWorld(course: Course): Promise<WorldAssets> {
  const { id } = course.file;
  // Bundled courses can come with measured land around the road. Without it, hills are made up from the road's own heights.
  const reading = loadPack<Omit<HeightModel, 'decimetres' | 'trees' | 'bare'>>(`land-${id}`).catch(() => null);
  landmarks ??= fetch('./world/landmarks.json').then((r) => r.json() as Promise<LandmarkData>).catch(() => null);
  const parts = await loadShared();
  // The trees are photographed as soon as the world is made. The rest is unpacked while the land is built.
  const { leaves, bark, barkN } = parts.forest;
  const first = unpack([leaves, ...Object.values(bark)]);
  const unpacked = unpack([...Object.values(barkN), ...Object.values(parts.riders).flatMap((b) => [b.color, b.mask, b.bump]), ...SURFACES.filter((n) => !n.startsWith('clouds')).map((n) => parts.surface[n])]);
  const land = await reading;
  await first;
  return { ...parts, landmarks: await landmarks, land: land && { ...land.meta, ...land.arrays } as HeightModel | null, unpacked };
}

interface Tile { group: THREE.Group; cells: number; planted: boolean; grid: HeightGrid; trees: Tree[]; drives: Drive[]; strip: THREE.Mesh | null }

const WOMEN = new Set(['Maya', 'Priya', 'Lucia', 'Ingrid', 'Aiko', 'Zoe', 'Clara', 'Nadia', 'Elise', 'Greta', 'Tara', 'Rosa', 'Anika', 'Marie', 'Leila', 'Camille', 'Freya', 'Sofia']);
const ACCENTS = [0x16191d, 0xf1f1ee, 0x12343b, 0xd8dde0, 0x30363d];

/** Your own rider and bike, from your settings. */
export const ownLook = (s: Pick<Settings, 'bike' | 'bikeColor' | 'look'>): CyclistLook => ({ ...drawnLook(s.look), bike: s.bike, frame: Number.parseInt(s.bikeColor.slice(1), 16) });

/** Draws a ride. World positions are kept relative to the rider so a 90 km course stays precise. */
export class World {
  view: View = 'chase';
  readonly renderer: THREE.WebGLRenderer;
  /** What the last frame drew, for the automated checks. */
  drawn = { triangles: 0, calls: 0 };
  /** Shaders the first frame needed that were not made ready for it, for the automated checks. */
  lateShaders: string[] = [];
  /** Takes over the camera. */
  director: Director | null = null;
  private away: Shot | null = null;
  private exact: { width: number; height: number } | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.15, 14000);
  private readonly moving = new THREE.Group(); // everything placed by world coordinates
  private readonly ground: Ground;
  private readonly road: Road;
  private readonly forest: Forest;
  private readonly village: Village;
  private readonly roadside: Roadside;
  private readonly paved = new Set<number>();
  private readonly grass: Grass;
  private readonly water: Water;
  private readonly sky: Sky;
  private readonly post: Post;
  private readonly mirror: Mirror | null;
  private readonly landNear: THREE.Material;
  private readonly landFar: THREE.Material;
  private readonly environment: THREE.WebGLRenderTarget;
  private readonly signs: Sign[];
  /** On connected roads arches are put up as the way ahead becomes known. */
  private readonly arches: { make: ArchMaker; up: Map<string, Sign> } | null;
  private readonly tiles = new Map<string, Tile>();
  private readonly farTiles = new Map<string, THREE.Mesh>();
  private readonly roads = new Map<number, THREE.Group>();
  private readonly player: Cyclist;
  /** Whether you are on the aero bars. It changes the look only. */
  tuck = false;
  private eyeDrop = 0;
  private readonly bots: Cyclist[] = [];
  private readonly ghost: Cyclist | null = null;
  private readonly sun = new THREE.DirectionalLight();
  private readonly shade: Shade;
  /** Where the kept shadows are centred: east, up and south in the world. */
  private readonly shadeAt = new THREE.Vector3(Infinity, 0, 0);
  private shadeSlice = -1;
  private readonly rain: Rain | null;
  private readonly spray: Spray | null;
  private readonly pollen: Pollen | null;
  private readonly leaves: Leaves | null;
  private readonly snow: Snow | null;
  private readonly landmarks: Landmarks | null;
  private readonly detail: (typeof DETAIL)[Detail];
  private readonly best: number;
  private readonly pace = new Pace();
  private quality: Quality = STEPS[0];
  private readonly clock: GpuClock;
  /** Milliseconds the graphics card spent on the frames that were finished since the last one. */
  cardTimes: number[] = [];
  private seconds = 0;
  private woods = 0;
  private camHeading: number | null = null;
  /** 1 riding along the course and -1 riding back, with every value between during the turn. */
  private way: number | null = null;
  private camPitch = 0;
  private frame = 0;
  private readonly eyeline = new Eyeline();
  private readonly resize: ResizeObserver;

  private readonly course: Course;

  /** `course` is the road the world is built around. The ride may take its own way over it. */
  constructor(course: Course, session: Shown, private readonly host: HTMLElement, private readonly assets: WorldAssets, detail: Detail = 'full', mine: CyclistLook, private readonly weather: Weather = 'day', season: Season = 'summer') {
    this.course = course = levelled(course);
    setSeason(course.file.theme, season); // both before anything that writes a shader
    setWeather(weather);
    installHaze();
    installSunlight(SHADOW_REACH, DETAIL[detail].soft);
    installSnow();
    this.sun.color.copy(light.sunColor);
    this.sun.intensity = light.sunPower;
    this.rain = light.wet ? new Rain() : null;
    this.detail = DETAIL[detail];
    const { air } = this.detail;
    this.spray = air && light.wet ? new Spray(WHEELS, WHEEL_R) : null;
    this.pollen = air && light.beams ? new Pollen() : null;
    this.leaves = air && look.falling ? new Leaves() : null;
    this.snow = light.snowing ? new Snow() : null;
    for (const p of [this.rain, this.spray, this.pollen, this.leaves, this.snow]) if (p) this.scene.add(p.mesh);
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.clock = new GpuClock(this.renderer.getContext() as WebGL2RenderingContext);
    this.best = Math.min(this.detail.ratio, window.devicePixelRatio);
    this.renderer.setPixelRatio(this.best);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.detail.soft ? THREE.BasicShadowMap : THREE.PCFShadowMap; // see sunlight.ts
    this.renderer.toneMapping = THREE.NoToneMapping; // post.ts does it
    this.renderer.info.autoReset = true;
    host.append(this.renderer.domElement);

    this.scene.fog = haze();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.detail.shadow, this.detail.shadow);
    fitShadow(this.sun.shadow.camera, SHADOW_REACH);
    this.sun.shadow.bias = this.detail.soft ? 0 : -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 1.6;
    this.shade = new Shade(this.renderer, this.sun);
    this.camera.layers.enable(MOVING);
    this.scene.add(this.sun, this.sun.target, this.moving);

    const { surface: t } = assets;
    this.sky = new Sky(t[light.panorama.name]);
    this.scene.add(this.sky.mesh);
    this.environment = this.sky.environment(this.renderer);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = light.sky;

    const theme = THEMES[course.file.theme] ?? THEMES.adirondack;
    this.ground = new Ground(course, assets.land);
    const textures = { grass: t.grass, grassN: t['grass-normal'], litter: t.litter, litterN: t['litter-normal'], rock: t.rock, rockN: t['rock-normal'], rough: t.rough, gravel: t.gravel, noise: t.noise };
    // Before anything is planted, because they keep their sites clear.
    this.landmarks = assets.landmarks && new Landmarks(course, this.ground, assets.landmarks);
    if (this.landmarks) {
      if (this.landmarks.groups.length) this.moving.add(...this.landmarks.groups);
      if (this.landmarks.distant) this.scene.add(this.landmarks.distant);
    }
    const runs = this.landmarks?.runs ?? null;
    this.landNear = landMaterial(textures, theme, false, runs);
    this.landFar = landMaterial(textures, theme, true, runs);
    this.road = new Road(course, this.ground, { asphalt: t.asphalt, asphaltN: t['asphalt-normal'], wear: t.roadwear, gravel: t.gravel, gravelN: t['gravel-normal'], grass: t.grass, noise: t.noise, rough: t['rough-road'] }, theme.grass);
    this.forest = new Forest(assets.forest, this.ground, theme.conifers, this.renderer);
    this.village = new Village(course, this.ground);
    this.roadside = new Roadside(course, this.ground, t.gravel, t.noise);
    this.grass = new Grass(this.detail.grass, theme.grass, theme.dry, (x, y) => {
      const tx = Math.floor(x / TILE);
      const ty = Math.floor(y / TILE);
      const have = this.tiles.get(`${tx},${ty}`);
      return have ? { grid: have.grid, ox: tx * TILE, oy: ty * TILE } : null;
    }, this.paved);
    this.water = new Water(this.ground.lakes, t.ripples);
    this.moving.add(this.forest.near, this.grass.mesh, ...this.water.meshes.map((m) => m.mesh));
    this.arches = course.endless ? { make: archMaker(), up: new Map() } : null;
    this.signs = this.arches ? [] : buildArches(course, session.timer.segments, { start: session.start, finish: session.line });
    for (const sign of this.signs) this.moving.add(sign.object);

    const rider = (look: CyclistLook, seed?: number) => {
      const c = new Cyclist(assets.riders, look, undefined, seed);
      this.scene.add(c.group);
      if (look.shadows) c.group.traverse((o) => o.layers.set(MOVING));
      return c;
    };
    this.player = rider({ ...mine, shadows: true });
    session.bots.bots.forEach((b, i) => {
      const pick = <T>(list: readonly T[], k: number) => list[Math.floor(hash(i, k) * list.length)];
      const { bike, frame } = botBike(i);
      const accent = pick(ACCENTS, 21);
      this.bots.push(rider({
        jersey: b.color, accent, design: pick(JERSEYS, 25).id, bike, frame,
        // Long tails go with aero bars; elsewhere most helmets have vents.
        helmet: hasAeroBars(bike) && hash(i, 26) < 0.6 ? 'timetrial' : pick(HELMETS.slice(0, 2), 27).id, helmetColor: pick([b.color, b.color, accent, 0xf1f1ee, 0x16191d], 28),
        skin: pick(SKINS, 23).color, hair: pick(HAIRS, 24).color, female: WOMEN.has(b.name), shadows: true,
      }, i));
    });
    if (session.ghost) this.ghost = rider({ ...mine, ghost: true });

    this.mirror = this.detail.mirror && this.water.open ? new Mirror(this.renderer, this.water) : null;
    this.post = new Post(this.renderer, this.detail.samples, this.detail.contact, light.exposure);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
  }

  /** What the weather sounds like: snow falls in silence. */
  get heard(): { weather: Weather; birds: number } { return { weather: light.snowing ? 'overcast' : this.weather, birds: look.birds }; }

  /** What the last timed frame cost the graphics card, in milliseconds. 0 when it can't be timed. */
  cardMs = 0;
  /** How far the detail has been lowered, in steps, as `1 of 7` for all of it. */
  get detailStep(): string { return `${this.pace.step + 1} of ${STEPS.length}`; }

  /** Share of full resolution being drawn, 0 to 1. */
  get sharpness(): number { return this.quality.sharpness; }

  /** The picture's size in pixels at full sharpness, and the graphics card that draws it. */
  get screen(): { width: number; height: number; card?: string } {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const card = info && String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    return { width: Math.round(this.host.clientWidth * this.best), height: Math.round(this.host.clientHeight * this.best), ...(card && { card }) };
  }

  /** Whether your bike has aero bars. */
  get canTuck(): boolean { return this.player.canTuck; }

  nextView(): View {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length];
    return this.view;
  }

  /** Draws at exactly this many pixels, whatever the window's size and however long it takes. Null goes back to filling the window. */
  setPicture(size: { width: number; height: number } | null): void {
    this.exact = size;
    this.renderer.domElement.style.objectFit = size ? 'contain' : '';
    this.draw(size ? STEPS[0] : STEPS[this.pace.step]); // a clip gets every detail
    this.fit();
  }

  private fit(): void {
    const w = this.exact?.width ?? Math.max(1, this.host.clientWidth);
    const h = this.exact?.height ?? Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(this.exact ? 1 : this.best * this.quality.sharpness);
    this.renderer.setSize(w, h);
    if (this.exact) Object.assign(this.renderer.domElement.style, { width: '100%', height: '100%' });
    this.post.resize();
    this.mirror?.resize();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Draws less when the graphics card gets too busy, and more again when it has room. */
  private keepPace(dt: number): void {
    this.cardTimes = this.clock.read();
    this.cardMs = this.cardTimes.at(-1) ?? this.cardMs;
    if (!this.exact && this.pace.tick(dt, this.cardTimes)) this.draw(STEPS[this.pace.step]);
  }

  private draw(q: Quality): void {
    const { detail } = this;
    const before = this.quality;
    this.quality = q;
    this.grass.thin(q.grass);
    this.post.smooth(Math.min(detail.samples, q.samples));
    const size = Math.min(detail.shadow, q.shadow);
    const { shadow } = this.sun;
    if (size !== shadow.mapSize.x) {
      shadow.mapSize.set(size, size);
      this.shade.reset();
    }
    if (q.sharpness !== before.sharpness) this.fit();
  }

  /**
   * Builds the start of a ride and draws its first frame. The graphics driver makes its shaders while the land is
   * built here and the pictures are unpacked elsewhere, so none of them waits for another.
   */
  async open(session: Shown): Promise<void> {
    const p = session.course.centre(session.distance);
    // A little of everything first, so that nearly every material is there to be made ready.
    this.streamTiles(p.x, p.y, 1);
    this.streamFar(p.x, p.y, 1);
    this.streamRoad(session, 1);
    const spare = this.post.prepare(this.scene, this.camera);
    this.preload(session);
    if (this.mirror) this.water.choose(this.water.meshes[0].mesh); // a lake that mirrors has a shader of its own
    spare.push(...this.post.prepare(this.scene, this.camera)); // whatever came with the rest
    await Promise.all([this.assets.unpacked, shadersReady(this.renderer)]);
    const shaders = () => (this.renderer.info.programs ?? []) as unknown as { cacheKey: string }[];
    const ready = new Set(shaders().map((p) => p.cacheKey));
    this.render(session, 0);
    this.lateShaders = shaders().map((p) => p.cacheKey).filter((k) => !ready.has(k));
    packAgain();
    for (const m of spare) m.dispose();
  }

  /** Build everything in view at once, for the start of a ride. */
  preload(session: Shown): void {
    const p = session.course.centre(session.distance);
    while (this.streamTiles(p.x, p.y, 1000)) { /* until nothing is missing */ }
    this.streamFar(p.x, p.y, Infinity);
    this.streamRoad(session, Infinity);
    this.putUpArches(session);
  }

  /** For a jump to another moment: nothing swings over from where it was. */
  cut(): void { this.camHeading = null; this.way = null; }

  /** Height of the ground as drawn, also beside the road. */
  groundAt(x: number, y: number): number {
    const g = this.ground.sample(x, y);
    return Math.max(g.height, this.road.heightAt(x, y) ?? -1e4, g.roadDistance < HALF + 5 ? vergeHeight(g.roadHeight, Math.max(HALF, g.roadDistance)) : -1e4);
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
  private place(ridden: Course, d: number, lane: number, way = 1): Placed {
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

  /** `real` is the time since the last frame, where the ride does not run at its own pace. */
  render(session: Shown, dt: number, real = dt): void {
    const { distance, course } = session;
    const running = session.running;
    this.way ??= session.dir;
    this.way += Math.max(-dt, Math.min(dt, session.dir - this.way)); // two seconds for the whole turn
    const me = this.place(course, distance, LANE, this.way);
    this.keepPace(real);
    this.seconds += dt;
    for (const x of [this.forest, this.grass, this.water]) x.tick(this.seconds);
    this.sky.update(this.seconds);
    Object.assign(worldAt, { x: me.x, y: -me.y, z: this.seconds, w: me.z });

    // Spread the building work out.
    if (this.frame % 4 === 0) this.streamTiles(me.x, me.y, 1);
    if (this.frame % 4 === 2) this.streamFar(me.x, me.y, 1);
    if (this.frame % 4 === 3) this.streamRoad(session, 1);
    if (this.frame % 40 === 20) this.putUpArches(session);
    this.frame++;
    const shot = this.director?.aim(me, this) ?? null;
    this.away = typeof shot === 'string' ? null : shot;
    if (typeof shot === 'string') this.view = shot;
    this.moveCamera(me, dt);
    this.aimEyeline(me);
    // What is drawn only close by goes around the rider, or around a camera that stands somewhere else.
    const near = this.away ? { x: me.x + this.camera.position.x, y: me.y - this.camera.position.z, z: me.z + this.camera.position.y } : me;
    this.forest.gather(near.x, near.y, this.nearTrees(near.x, near.y), this.eyeline, !this.away && this.view === 'high');
    this.grass.gather(near.x, near.y, this.eyeline);
    this.water.show(me.x, me.y);
    this.landmarks?.show(me);
    for (const o of this.moving.children) {
      o.position.set(o.userData.wx - me.x, -me.z, -(o.userData.wy - me.y));
    }
    for (const { object: o } of this.arches?.up.values() ?? this.signs) {
      o.visible = Math.hypot(o.position.x, o.position.z) < 900;
    }

    this.pose(this.player, me, me);
    this.player.group.visible = !!this.away || this.view !== 'rider';
    const { cadence, power } = session.input;
    this.player.animate(running ? dt : 0, {
      speed: session.speed, cadence: cadence || (power > 0 ? 80 : 0), power, tuck: this.tuck, grade: session.dir * course.gradeAt(distance),
    });
    session.bots.bots.forEach((b, i) => {
      const own = b.on ?? course; // riders who took another way at a junction
      const near = own === course ? Math.abs(b.d - distance) < 700 : Math.hypot(own.centre(b.d).x - me.x, own.centre(b.d).y - me.y) < 700;
      this.bots[i].group.visible = near;
      if (!near) return;
      // Move aside when level with you.
      const level = own === course && b.dir === session.dir ? Math.max(0, 1 - Math.abs(b.d - distance) / 5) : 0;
      const lane = b.offset + (b.offset < LANE ? -1 : 1) * Math.max(0, 0.9 - Math.abs(b.offset - LANE)) * level;
      this.pose(this.bots[i], this.place(own, b.d, lane, b.dir), me);
      this.bots[i].seenFrom(this.bots[i].group.position.distanceTo(this.camera.position));
      this.bots[i].cruise(running ? dt : 0, { speed: b.speed, cadence: b.cadence, power: b.power, grade: b.dir * own.gradeAt(b.d) });
    });
    if (this.ghost && !session.ghost) this.ghost.group.visible = false;
    if (this.ghost && session.ghost) {
      const d = session.ghost.distanceAt(session.time);
      const near = Math.abs(d - distance) < 700;
      this.ghost.group.visible = near;
      if (near) {
        this.pose(this.ghost, this.place(course, d, 0.5), me);
        this.ghost.seenFrom(this.ghost.group.position.distanceTo(this.camera.position));
        this.ghost.cruise(running ? dt : 0, { speed: session.speed, cadence: 82, grade: course.gradeAt(d) });
      }
    }
    this.rain?.update(near, dt);
    this.pollen?.update(near, dt, this.seconds);
    this.snow?.update(near, dt, this.seconds);
    if (this.leaves) {
      if (this.frame % 30 === 1) this.woods = this.ground.forest(me.x, me.y, this.ground.sample(me.x, me.y).roadDistance + 15);
      this.leaves.update(near, dt, this.seconds, Math.min(1, this.woods * 0.5 * look.falling));
    }
    this.spray?.update([
      ...(this.player.group.visible ? [{ group: this.player.group, speed: session.speed }] : []),
      ...session.bots.bots.map((b, i) => ({ group: this.bots[i].group, speed: b.speed })).filter((b) => b.group.visible)
        .sort((a, b) => a.group.position.lengthSq() - b.group.position.lengthSq()),
    ], this.seconds);
    this.aimSun(me);
    this.clock.begin();
    this.mirror?.render(this.scene, this.camera, [this.grass.mesh, ...[this.rain, this.spray, this.pollen, this.leaves, this.snow].flatMap((p) => (p ? [p.mesh] : [])), ...this.bots.map((b) => b.group), this.player.group]);
    this.drawn = this.post.render(this.scene, this.camera, this.sun);
    this.clock.end();
  }

  /** The ride as it looks now, without the numbers over it. */
  photo(session: Shown): Promise<Blob> {
    this.render(session, 0); // the canvas keeps its picture only until the browser has shown it
    return new Promise((resolve, reject) => {
      this.renderer.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be made.'))), 'image/jpeg', 0.95);
    });
  }

  /** Centres the shadows ahead of the camera, in whole texels so their edges hold still. They stay there until the view moves on. */
  private aimSun(me: Placed): void {
    const h = this.camHeading ?? me.heading;
    const ahead = this.away ? 0 : this.view === 'side' ? 10 : SHADOW_REACH * 0.62;
    const at = new THREE.Vector3(me.x + Math.cos(h) * ahead, me.z, -me.y - Math.sin(h) * ahead);
    // The trees were chosen anew for this slice of land, or it slid away under a camera that stands still.
    if (this.shadeSlice !== this.eyeline.version || at.distanceTo(this.shadeAt) > SHADOW_SLIDE) {
      this.shadeSlice = this.eyeline.version;
      const right = new THREE.Vector3(0, 1, 0).cross(light.sun).normalize();
      const up = light.sun.clone().cross(right);
      const texel = (2 * SHADOW_REACH) / this.sun.shadow.mapSize.x;
      for (const axis of [right, up]) {
        const along = at.dot(axis);
        at.addScaledVector(axis, Math.round(along / texel) * texel - along);
      }
      this.shadeAt.copy(at);
      this.shade.stale();
    }
    const { target, position } = this.sun;
    target.position.set(this.shadeAt.x - me.x, this.shadeAt.y - me.z, this.shadeAt.z + me.y);
    position.copy(target.position).addScaledVector(light.sun, 260);
  }

  /** Works out which of the land around the rider the camera can see. */
  private aimEyeline(me: Placed): void {
    const { camera } = this;
    const f = camera.getWorldDirection(new THREE.Vector3());
    // Looking down widens the view on the ground.
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect / Math.max(0.5, Math.hypot(f.x, f.z)));
    this.eyeline.aim(me.x + camera.position.x, me.y - camera.position.z, Math.atan2(-f.z, f.x), half);
  }

  private pose(c: Cyclist, p: Placed, me: Placed): void {
    c.group.position.set(p.x - me.x, p.z - me.z, -(p.y - me.y));
    c.group.rotation.set(0, p.heading, p.pitch, 'YXZ');
  }

  private moveCamera(me: Placed, dt: number): void {
    if (this.camHeading === null) { this.camHeading = me.heading; this.camPitch = me.pitch; }
    const ease = Math.min(1, dt * 2.2);
    this.camHeading += Math.atan2(Math.sin(me.heading - this.camHeading), Math.cos(me.heading - this.camHeading)) * ease;
    this.camPitch += (me.pitch - this.camPitch) * ease;
    const h = this.camHeading;
    const f = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h));
    const right = new THREE.Vector3(Math.sin(h), 0, Math.cos(h));
    const rise = Math.tan(this.camPitch);
    const eye = new THREE.Vector3();
    const look = new THREE.Vector3();
    switch (this.view) {
      case 'rider':
        this.eyeDrop += ((this.tuck ? 0.14 : 0) - this.eyeDrop) * Math.min(1, dt * 4);
        eye.copy(f).multiplyScalar(0.25).setY(1.62 - this.eyeDrop);
        look.copy(f).multiplyScalar(20).setY(1.0 + rise * 20);
        break;
      case 'side':
        eye.copy(right).multiplyScalar(-4.6).addScaledVector(f, 1.6).setY(1.35);
        look.copy(f).multiplyScalar(0.3).setY(0.92);
        break;
      case 'high':
        eye.copy(f).multiplyScalar(-22).setY(13 - rise * 22);
        look.copy(f).multiplyScalar(25).setY(rise * 25);
        break;
      default:
        eye.copy(f).multiplyScalar(-4.7).addScaledVector(right, -0.55).setY(2.05 - rise * 4.7);
        look.copy(f).multiplyScalar(12).setY(1.05 + rise * 12);
    }
    this.camera.position.copy(this.away?.eye ?? eye);
    this.camera.lookAt(this.away?.look ?? look);
    const fov = this.away?.fov ?? FOV;
    if (this.camera.fov === fov) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /* ---------- streaming ---------- */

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
    const cx = Math.floor(x / TILE);
    const cy = Math.floor(y / TILE);
    const wanted: { id: string; tx: number; ty: number; cells: number; planted: boolean; dist: number }[] = [];
    for (let i = -VIEW_TILES; i <= VIEW_TILES; i++) {
      for (let j = -VIEW_TILES; j <= VIEW_TILES; j++) {
        const tx = cx + i;
        const ty = cy + j;
        const dist = Math.hypot((tx + 0.5) * TILE - x, (ty + 0.5) * TILE - y);
        if (dist > VIEW + TILE * 0.3) continue;
        const cells = dist < 480 ? 64 : dist < 900 ? 24 : 12;
        wanted.push({ id: `${tx},${ty}`, tx, ty, cells, planted: dist < 1250, dist });
      }
    }
    wanted.sort((a, b) => a.dist - b.dist);
    const keep = new Set(wanted.map((w) => w.id));
    for (const id of this.tiles.keys()) if (!keep.has(id)) this.dropTile(id);
    let built = 0;
    for (const w of wanted) {
      if (built >= budget) break;
      const have = this.tiles.get(w.id);
      // Never rebuild just to lose detail; tiles go when they leave the view.
      if (have && have.cells >= w.cells && (have.planted || !w.planted)) continue;
      const ox = w.tx * TILE;
      const oy = w.ty * TILE;
      const { geometry, grid } = landGeometry(this.ground, ox, oy, TILE, w.cells);
      const land = new THREE.Mesh(geometry, this.landNear);
      land.renderOrder = ORDER.land;
      land.receiveShadow = true;
      land.userData.own = true;
      if (have) {
        // Only the land changes when a tile gains detail; its trees stay as they are.
        const old = have.group.children[0] as THREE.Mesh;
        old.geometry.dispose();
        have.group.remove(old);
        have.group.children.unshift(land);
        land.parent = have.group;
        have.cells = w.cells;
        have.grid = grid;
        if (w.cells === 64) this.grass.clear();
      }
      const tile = have ?? { group: new THREE.Group(), cells: w.cells, planted: false, grid, trees: [], drives: [], strip: null };
      if (!have) {
        tile.group.add(land);
        tile.group.userData = { wx: ox, wy: oy };
        this.tiles.set(w.id, tile);
        this.moving.add(tile.group);
      }
      if (w.planted && !tile.planted) {
        const homes = this.village.settle(ox, oy, TILE);
        tile.drives = homes.map((h) => this.roadside.driveway(h)).filter((d) => d !== null);
        for (const d of tile.drives) for (const k of pavedBy(d)) this.paved.add(k);
        tile.trees = this.forest.plant(ox, oy, TILE).filter((t) => homes.every((h) => Math.hypot(h.x - t.x, h.y - t.y) > 15)
          && tile.drives.every((d) => d.every((p) => Math.hypot(p.x - t.x, p.y - t.y) > 4)));
        const pictures = this.forest.pictures(tile.trees, ox, oy, TILE);
        if (pictures) {
          pictures.userData.own = true;
          tile.group.add(pictures);
        }
        for (const o of this.village.build(homes, ox, oy)) tile.group.add(o);
        for (const o of this.roadside.yards(tile.drives, this.paved, ox, oy)) tile.group.add(o);
        tile.planted = true;
      }
      this.layDrives(tile, ox, oy);
      if (w.dist < 2 * TILE) this.shade.stale();
      built++;
    }
    return built;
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
    const cx = Math.floor(x / FAR_TILE);
    const cy = Math.floor(y / FAR_TILE);
    const span = Math.ceil(FAR_VIEW / FAR_TILE);
    const wanted: { id: string; tx: number; ty: number; dist: number }[] = [];
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        const tx = cx + i;
        const ty = cy + j;
        const dist = Math.hypot((tx + 0.5) * FAR_TILE - x, (ty + 0.5) * FAR_TILE - y);
        if (dist < FAR_VIEW) wanted.push({ id: `${tx},${ty}`, tx, ty, dist });
      }
    }
    const keep = new Set(wanted.map((w) => w.id));
    for (const [id, m] of this.farTiles) {
      if (keep.has(id)) continue;
      this.moving.remove(m);
      m.geometry.dispose();
      this.farTiles.delete(id);
    }
    wanted.sort((a, b) => a.dist - b.dist);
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

  private streamRoad(session: Shown, budget: number): void {
    const { course } = this;
    const lap = course.lapDistance(session.distance);
    const p = session.course.centre(session.distance);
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
    for (const [c, g] of this.roads) {
      if (wanted.has(c)) continue;
      this.moving.remove(g);
      release(g);
      this.roads.delete(c);
    }
    for (const [c] of [...wanted].sort((a, b) => a[1] - b[1])) {
      if (this.roads.has(c)) continue;
      if (budget-- <= 0) break;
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
        for (const k of pavedBy(Array.from({ length: steps }, (_, i) => ({ x: wx + ((r.x - wx) * i) / steps, y: wy + ((r.y - wy) * i) / steps })))) this.paved.add(k);
      }
      if (!piece) this.grass.clear();
      this.roads.set(c, g);
      this.moving.add(g);
      this.shade.stale();
    }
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
        this.shade.stale();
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
    this.resize.disconnect();
    for (const id of [...this.tiles.keys()]) this.dropTile(id);
    for (const g of this.roads.values()) release(g);
    for (const m of this.farTiles.values()) m.geometry.dispose();
    for (const c of [this.player, ...this.bots, ...(this.ghost ? [this.ghost] : [])]) c.dispose();
    this.landmarks?.dispose();
    this.forest.dispose();
    this.grass.dispose();
    for (const p of [this.rain, this.spray, this.pollen, this.leaves, this.snow]) p?.dispose();
    this.clock.dispose();
    this.post.dispose();
    this.shade.dispose();
    this.mirror?.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

/** Frees what a tile or piece of road made for itself, not the shapes it shares. */
function release(group: THREE.Object3D): void {
  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) o.dispose();
    else if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
}
