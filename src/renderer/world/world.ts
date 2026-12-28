import * as THREE from 'three';
import type { Course } from '../../shared/course';
import type { Season } from '../../shared/timeOfYear';
import type { Weather } from '../../shared/weather';
import { Air } from './air';
import { packAgain } from './assets';
import type { CyclistLook } from './cyclist';
import { Eyeline } from './eyeline';
import { GpuClock } from './gpuClock';
import { levelled } from './level';
import type { WorldAssets } from './loading';
import { Mirror } from './mirror';
import { Pace, type Quality, STEPS } from './pace';
import { Post } from './post';
import { Riders } from './riders';
import { Scenery } from './scenery';
import { installSnow, look, setSeason } from './season';
import { MOVING } from './shade';
import { LANE, type Placed, type Shot, type Shown, type View } from './shown';
import { haze, installHaze, light, setWeather, Sky } from './sky';
import { SHADOW_REACH, Sun } from './sun';
import { installSunlight, worldAt } from './sunlight';
import { Viewpoint } from './viewpoint';
import { shadersReady } from './warm';

export type Detail = 'full' | 'light';
const DETAIL = {
  full: { samples: 4, soft: true, contact: true, mirror: true, air: true, shadow: 4096, grass: 9, ratio: 2 },
  light: { samples: 2, soft: false, contact: false, mirror: false, air: false, shadow: 2048, grass: 3, ratio: 1 },
};

/** Films a replay. It answers with a shot of its own, or with one of the usual views. */
export interface Director { aim(rider: Placed, world: Pick<World, 'groundAt' | 'hidden'>): Shot | View }

/** How the world looks: the settings a ride starts with. */
export interface WorldOptions { mine: CyclistLook; detail?: Detail; weather?: Weather; season?: Season }

/** Draws a ride. World positions are kept relative to the rider so a 90 km course stays precise. */
export class World {
  readonly renderer: THREE.WebGLRenderer;
  /** What the last frame drew, for the automated checks. */
  drawn = { triangles: 0, calls: 0 };
  /** Shaders the first frame needed that were not made ready for it, for the automated checks. */
  lateShaders: string[] = [];
  /** Takes over the camera. */
  director: Director | null = null;
  /** Milliseconds the graphics card spent on the frames that were finished since the last one. */
  cardTimes: number[] = [];
  /** What the last timed frame cost the graphics card, in milliseconds. 0 when it can't be timed. */
  cardMs = 0;
  private readonly weather: Weather;
  private readonly detail: (typeof DETAIL)[Detail];
  private readonly scene = new THREE.Scene();
  private readonly sun: Sun;
  private readonly sky: Sky;
  private readonly environment: THREE.WebGLRenderTarget;
  private readonly scenery: Scenery;
  private readonly riders: Riders;
  private readonly air: Air;
  private readonly viewpoint = new Viewpoint();
  private readonly eyeline = new Eyeline();
  private readonly mirror: Mirror | null;
  private readonly post: Post;
  private readonly resize: ResizeObserver;
  private readonly best: number;
  private readonly pace = new Pace();
  private readonly clock: GpuClock;
  private quality: Quality = STEPS[0];
  private exact: { width: number; height: number } | null = null;
  private seconds = 0;
  private frame = 0;
  /** 1 riding along the course and -1 riding back, with every value between during the turn. */
  private way: number | null = null;

  /** `course` is the road the world is built around. The ride may take its own way over it. */
  constructor(course: Course, session: Shown, private readonly host: HTMLElement, private readonly assets: WorldAssets, options: WorldOptions) {
    const { mine, detail = 'full', weather = 'day', season = 'summer' } = options;
    this.detail = DETAIL[detail];
    this.weather = weather;
    setSeason(course.file.theme, season); // both before anything that writes a shader
    setWeather(weather);
    installHaze();
    installSunlight(SHADOW_REACH, this.detail.soft);
    installSnow();
    this.best = Math.min(this.detail.ratio, window.devicePixelRatio);
    this.renderer = makeRenderer(this.best, this.detail.soft);
    this.clock = new GpuClock(this.renderer.getContext() as WebGL2RenderingContext);
    host.append(this.renderer.domElement);

    const { scene } = this;
    scene.fog = haze();
    this.sun = new Sun(this.renderer, this.detail.soft, this.detail.shadow);
    this.sky = new Sky(assets.surface[light.panorama.name]);
    this.environment = this.sky.environment(this.renderer);
    scene.environment = this.environment.texture;
    scene.environmentIntensity = light.sky;
    this.scenery = new Scenery(levelled(course), session, assets, this.renderer, this.detail.grass, () => this.sun.shade.stale());
    this.riders = new Riders(assets.riders, (...at) => this.scenery.place(...at), session, mine);
    this.air = new Air(this.scenery.ground, this.detail.air);
    scene.add(this.sun.lamp, this.sun.lamp.target, this.sky.mesh, this.scenery.moving, ...this.riders.groups, ...this.air.meshes);
    if (this.scenery.landmarks?.distant) scene.add(this.scenery.landmarks.distant);

    this.viewpoint.camera.layers.enable(MOVING);
    this.mirror = this.detail.mirror && this.scenery.water.open ? new Mirror(this.renderer, this.scenery.water) : null;
    this.post = new Post(this.renderer, this.detail.samples, this.detail.contact, light.exposure);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
  }

  get view(): View { return this.viewpoint.view; }
  set view(v: View) { this.viewpoint.view = v; }
  nextView(): View { return this.viewpoint.next(); }

  /** Whether you are on the aero bars. It changes the look only. */
  get tuck(): boolean { return this.riders.tuck; }
  set tuck(on: boolean) { this.riders.tuck = on; }

  /** Whether your bike has aero bars. */
  get canTuck(): boolean { return this.riders.player.canTuck; }

  /** What the weather sounds like: snow falls in silence. */
  get heard(): { weather: Weather; birds: number } { return { weather: light.snowing ? 'overcast' : this.weather, birds: look.birds }; }

  /** How far the detail has been lowered, in steps, as `1 of 7` for all of it. */
  get detailStep(): string { return `${this.pace.step + 1} of ${STEPS.length}`; }

  /** Share of full resolution being drawn, 0 to 1. */
  get sharpness(): number { return this.quality.sharpness; }

  /** The picture's size in pixels at full sharpness, and the graphics card that draws it. */
  get screen(): { width: number; height: number; card?: string } {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const card = info && String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    const [width, height] = [this.host.clientWidth, this.host.clientHeight].map((n) => Math.round(n * this.best));
    return { width, height, ...(card && { card }) };
  }

  groundAt(x: number, y: number): number { return this.scenery.groundAt(x, y); }
  hidden(...between: Parameters<Scenery['hidden']>): boolean { return this.scenery.hidden(...between); }

  /** Draws at exactly this many pixels, whatever the window's size and however long it takes. Null goes back to filling the window. */
  setPicture(size: { width: number; height: number } | null): void {
    this.exact = size;
    this.renderer.domElement.style.objectFit = size ? 'contain' : '';
    this.draw(size ? STEPS[0] : STEPS[this.pace.step]); // a clip gets every detail
    this.fit();
  }

  /**
   * Builds the start of a ride and draws its first frame. The graphics driver makes its shaders while the land is
   * built here and the pictures are unpacked elsewhere, so none of them waits for another.
   */
  async open(session: Shown): Promise<void> {
    const { scene, viewpoint: { camera }, scenery: { water } } = this;
    this.scenery.sample(session);
    const spare = this.post.prepare(scene, camera);
    this.scenery.preload(session);
    if (this.mirror) water.choose(water.meshes[0].mesh); // a lake that mirrors has a shader of its own
    spare.push(...this.post.prepare(scene, camera)); // whatever came with the rest
    await Promise.all([this.assets.unpacked, shadersReady(this.renderer)]);
    const shaders = () => ((this.renderer.info.programs ?? []) as unknown as { cacheKey: string }[]).map((p) => p.cacheKey);
    const ready = new Set(shaders());
    this.render(session, 0);
    this.lateShaders = shaders().filter((k) => !ready.has(k));
    packAgain();
    for (const m of spare) m.dispose();
  }

  /** Build everything in view at once, for the start of a ride. */
  preload(session: Shown): void { this.scenery.preload(session); }

  /** For a jump to another moment: nothing swings over from where it was. */
  cut(): void { this.viewpoint.heading = null; this.way = null; }

  /** `real` is the time since the last frame, where the ride does not run at its own pace. */
  render(session: Shown, dt: number, real = dt): void {
    const { scenery, viewpoint } = this;
    this.way ??= session.dir;
    this.way += Math.max(-dt, Math.min(dt, session.dir - this.way)); // two seconds for the whole turn
    const me = scenery.place(session.course, session.distance, LANE, this.way);
    this.keepPace(real);
    this.seconds += dt;
    scenery.tick(this.seconds);
    this.sky.update(this.seconds);
    Object.assign(worldAt, { x: me.x, y: -me.y, z: this.seconds, w: me.z });
    scenery.stream(session, me, this.frame++);

    viewpoint.take(this.director?.aim(me, this) ?? null);
    viewpoint.move(me, dt, this.tuck);
    viewpoint.aim(this.eyeline, me);
    const near = viewpoint.middle(me);
    scenery.show(me, near, this.eyeline, !viewpoint.away && viewpoint.view === 'high');
    this.riders.update(session, me, dt, viewpoint.camera.position, viewpoint.showsRider);
    this.air.update(near, me, dt, this.seconds, this.frame, this.riders.onRoad(session));
    this.sun.aim(me, viewpoint, this.eyeline.version);
    this.clock.begin();
    this.mirror?.render(this.scene, viewpoint.camera, [scenery.grass.mesh, ...this.air.meshes, ...this.riders.unmirrored]);
    this.drawn = this.post.render(this.scene, viewpoint.camera, this.sun.lamp);
    this.clock.end();
  }

  /** The ride as it looks now, without the numbers over it. */
  photo(session: Shown): Promise<Blob> {
    this.render(session, 0); // the canvas keeps its picture only until the browser has shown it
    return new Promise((resolve, reject) => {
      const done = (b: Blob | null) => (b ? resolve(b) : reject(new Error('The picture could not be made.')));
      this.renderer.domElement.toBlob(done, 'image/jpeg', 0.95);
    });
  }

  dispose(): void {
    this.resize.disconnect();
    for (const part of [this.scenery, this.riders, this.air, this.clock, this.post, this.sun.shade, this.mirror, this.environment]) {
      part?.dispose();
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private fit(): void {
    const w = this.exact?.width ?? Math.max(1, this.host.clientWidth);
    const h = this.exact?.height ?? Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(this.exact ? 1 : this.best * this.quality.sharpness);
    this.renderer.setSize(w, h);
    if (this.exact) Object.assign(this.renderer.domElement.style, { width: '100%', height: '100%' });
    this.post.resize();
    this.mirror?.resize();
    const { camera } = this.viewpoint;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  /** Draws less when the graphics card gets too busy, and more again when it has room. */
  private keepPace(dt: number): void {
    this.cardTimes = this.clock.read();
    this.cardMs = this.cardTimes.at(-1) ?? this.cardMs;
    if (!this.exact && this.pace.tick(dt, this.cardTimes)) this.draw(STEPS[this.pace.step]);
  }

  private draw(q: Quality): void {
    const before = this.quality;
    this.quality = q;
    this.scenery.grass.thin(q.grass);
    this.post.smooth(Math.min(this.detail.samples, q.samples));
    this.sun.resize(Math.min(this.detail.shadow, q.shadow));
    if (q.sharpness !== before.sharpness) this.fit();
  }
}

function makeRenderer(pixelRatio: number, soft: boolean): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = soft ? THREE.BasicShadowMap : THREE.PCFShadowMap; // see sunlight.ts
  renderer.toneMapping = THREE.NoToneMapping; // post.ts does it
  renderer.info.autoReset = true;
  return renderer;
}
