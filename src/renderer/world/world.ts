import * as THREE from 'three';
import type { Course } from '../../shared/course';
import type { RideSession } from '../../shared/session';
import { Cyclist } from './cyclist';
import { Ground } from './ground';
import { hash } from './noise';
import { buildArches, Road, ROAD_CHUNK, Scenery, TILE, type Sign } from './scenery';

const VIEW_TILES = 5;
const FOG_FAR = 1650;
const ROAD_AHEAD = 1500;
const LANE = 1.6;
const SKY_TOP = 0x3f8fd6;
const HORIZON = 0xcfe4ee;

export type View = 'chase' | 'rider' | 'side' | 'high';
const VIEWS: View[] = ['chase', 'rider', 'side', 'high'];

interface Placed { x: number; y: number; z: number; heading: number; pitch: number }

/** Draws a ride. World positions are kept relative to the rider so a 90 km course stays precise. */
export class World {
  view: View = 'chase';
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(58, 1, 0.1, 6000);
  private readonly moving = new THREE.Group(); // everything placed by world coordinates
  private readonly ground: Ground;
  private readonly scenery: Scenery;
  private readonly road: Road;
  private readonly signs: Sign[];
  private readonly tiles = new Map<string, { group: THREE.Group; cells: number; planted: boolean }>();
  private readonly roads = new Map<number, THREE.Group>();
  private readonly player = new Cyclist({ jersey: 0xffc22e, shadows: true });
  private readonly bots: Cyclist[] = [];
  private readonly ghost: Cyclist | null = null;
  private readonly sun = new THREE.DirectionalLight(0xfff1d6, 2.6);
  private readonly sky: THREE.Mesh;
  private readonly clouds = new THREE.Group();
  private camHeading: number | null = null;
  private camPitch = 0;
  private frame = 0;
  private readonly resize: ResizeObserver;

  constructor(private readonly course: Course, session: RideSession, private readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    host.append(this.renderer.domElement);

    this.scene.fog = new THREE.Fog(HORIZON, 350, FOG_FAR);
    this.scene.add(new THREE.HemisphereLight(0xd6ecff, 0x7c8a5a, 1.7));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const s = this.sun.shadow.camera;
    s.left = s.bottom = -45;
    s.right = s.top = 45;
    s.near = 10;
    s.far = 260;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.sun, this.sun.target, this.moving);

    this.sky = makeSky();
    this.scene.add(this.sky);
    this.makeClouds();
    this.scene.add(this.clouds);

    this.ground = new Ground(course);
    this.scenery = new Scenery(this.ground, course.file.theme);
    this.scenery.baseHeight = (course.minZ + course.maxZ) / 2;
    this.road = new Road(course);
    this.signs = buildArches(course, session.timer.segments);
    for (const sign of this.signs) this.moving.add(sign.object);

    this.scene.add(this.player.group);
    for (const b of session.bots.bots) {
      const c = new Cyclist({ jersey: b.color, shadows: true });
      this.bots.push(c);
      this.scene.add(c.group);
    }
    if (session.ghost) {
      this.ghost = new Cyclist({ jersey: 0xffffff, ghost: true });
      this.scene.add(this.ghost.group);
    }

    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
  }

  nextView(): View {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length];
    return this.view;
  }

  private fit(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Build everything in view at once, for the start of a ride. */
  preload(distance: number): void {
    const p = this.course.centre(distance);
    while (this.streamTiles(p.x, p.y, 1000)) { /* until nothing is missing */ }
    this.streamRoad(distance, Infinity);
  }

  private place(d: number, lane: number): Placed {
    const a = this.course.lane(d - 0.6, lane);
    const b = this.course.lane(d + 0.6, lane);
    const run = Math.hypot(b.x - a.x, b.y - a.y);
    return {
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2,
      heading: run > 0.02 ? Math.atan2(b.y - a.y, b.x - a.x) : this.course.segmentHeading(d),
      pitch: Math.atan2(b.z - a.z, Math.max(run, 0.8)),
    };
  }

  render(session: RideSession, dt: number): void {
    const { distance } = session;
    const me = this.place(distance, LANE);
    const running = session.running;

    if (this.frame++ % 3 === 0) this.streamTiles(me.x, me.y, 1); // spread the work out
    this.streamRoad(distance, 2);
    for (const o of this.moving.children) {
      o.position.set(o.userData.wx - me.x, -me.z, -(o.userData.wy - me.y));
    }
    for (const sign of this.signs) {
      const o = sign.object;
      o.visible = Math.hypot(o.position.x, o.position.z) < 900;
    }

    this.pose(this.player, me, me);
    this.player.group.visible = this.view !== 'rider';
    this.player.animate(running ? dt : 0, session.speed, session.input.cadence || (session.input.power > 0 ? 80 : 0));
    session.bots.bots.forEach((b, i) => {
      const near = Math.abs(b.d - distance) < 900;
      this.bots[i].group.visible = near;
      if (!near) return;
      // Move aside when level with you.
      const level = Math.max(0, 1 - Math.abs(b.d - distance) / 5);
      const lane = b.offset + (b.offset < LANE ? -1 : 1) * Math.max(0, 0.9 - Math.abs(b.offset - LANE)) * level;
      this.pose(this.bots[i], this.place(b.d, lane), me);
      this.bots[i].animate(running ? dt : 0, b.speed, b.cadence);
    });
    if (this.ghost && session.ghost) {
      const d = session.ghost.distanceAt(session.time);
      const near = Math.abs(d - distance) < 900;
      this.ghost.group.visible = near;
      if (near) {
        this.pose(this.ghost, this.place(d, 0.5), me);
        this.ghost.animate(running ? dt : 0, session.speed, 82);
      }
    }
    this.moveCamera(me, dt);
    this.sun.position.set(-70, 95, 60);
    this.sun.target.position.set(0, 0, 0);
    this.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  private pose(c: Cyclist, p: Placed, me: Placed): void {
    c.group.position.set(p.x - me.x, p.z - me.z + 0.01, -(p.y - me.y));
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
        eye.copy(f).multiplyScalar(0.25).setY(1.62);
        look.copy(f).multiplyScalar(20).setY(1.0 + rise * 20);
        break;
      case 'side':
        eye.copy(right).multiplyScalar(-5.5).addScaledVector(f, 1.5).setY(1.5);
        look.copy(f).multiplyScalar(0.4).setY(0.95);
        break;
      case 'high':
        eye.copy(f).multiplyScalar(-22).setY(13 - rise * 22);
        look.copy(f).multiplyScalar(25).setY(rise * 25);
        break;
      default:
        eye.copy(f).multiplyScalar(-5.6).addScaledVector(right, -0.5).setY(2.55 - rise * 5.6);
        look.copy(f).multiplyScalar(12).setY(1.0 + rise * 12);
    }
    this.camera.position.copy(eye);
    this.camera.lookAt(look);
  }

  /* ---------- streaming ---------- */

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
        if (dist > FOG_FAR + TILE * 0.7) continue;
        const cells = dist < 560 ? 32 : dist < 1050 ? 16 : 8;
        wanted.push({ id: `${tx},${ty}`, tx, ty, cells, planted: dist < 1100, dist });
      }
    }
    wanted.sort((a, b) => a.dist - b.dist);
    const keep = new Set(wanted.map((w) => w.id));
    for (const [id, t] of this.tiles) if (!keep.has(id)) this.dropTile(id, t.group);
    let built = 0;
    for (const w of wanted) {
      if (built >= budget) break;
      const have = this.tiles.get(w.id);
      // Never rebuild just to lose detail; tiles go when they leave the view.
      if (have && have.cells >= w.cells && (have.planted || !w.planted)) continue;
      const group = this.scenery.tile(w.tx, w.ty, w.cells, w.planted);
      if (have) this.dropTile(w.id, have.group);
      this.tiles.set(w.id, { group, cells: w.cells, planted: w.planted });
      this.moving.add(group);
      built++;
    }
    return built;
  }

  private dropTile(id: string, group: THREE.Group): void {
    this.moving.remove(group);
    Scenery.disposeTile(group);
    this.tiles.delete(id);
  }

  private streamRoad(distance: number, budget: number): void {
    const { course } = this;
    const span = ROAD_CHUNK * course.step;
    const lap = course.lapDistance(distance);
    const keep = new Set<number>();
    // Nearby road counts even when it belongs to another part of the course.
    const p = course.centre(distance);
    for (let c = 0; c < this.road.count; c++) {
      const mid = Math.min(course.n - 1, c * ROAD_CHUNK + ROAD_CHUNK / 2);
      let ahead = c * span - lap;
      if (course.isLoop && ahead < -course.lapLength / 2) ahead += course.lapLength;
      const near = Math.hypot(course.x[mid] - p.x, course.y[mid] - p.y) < ROAD_AHEAD;
      if (near || (ahead > -span && ahead < 400)) keep.add(c);
    }
    for (const [c, g] of this.roads) {
      if (keep.has(c)) continue;
      this.moving.remove(g);
      Road.disposeChunk(g);
      this.roads.delete(c);
    }
    for (const c of keep) {
      if (this.roads.has(c)) continue;
      if (budget-- <= 0) break;
      const g = this.road.chunk(c);
      this.roads.set(c, g);
      this.moving.add(g);
    }
  }

  private makeClouds(): void {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, fog: false });
    const puff = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 16; i++) {
      const a = hash(i, 1) * Math.PI * 2;
      const r = 1900 + hash(i, 2) * 1300;
      const cloud = new THREE.Group();
      for (let k = 0; k < 5; k++) {
        const m = new THREE.Mesh(puff, mat);
        const s = 60 + hash(i, k + 5) * 70;
        m.scale.set(s * 1.7, s * 0.4, s);
        m.position.set((k - 2) * 75, hash(k, i) * 18, hash(i + 9, k) * 60);
        cloud.add(m);
      }
      cloud.position.set(Math.cos(a) * r, 520 + hash(i, 3) * 420, Math.sin(a) * r);
      cloud.rotation.y = -a + Math.PI / 2;
      this.clouds.add(cloud);
    }
  }

  dispose(): void {
    this.resize.disconnect();
    for (const [id, t] of this.tiles) this.dropTile(id, t.group);
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function makeSky(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(SKY_TOP) }, horizon: { value: new THREE.Color(HORIZON) } },
    vertexShader: 'varying vec3 v; void main() { v = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; varying vec3 v;
      void main() {
        float h = max(0.0, normalize(v).y);
        gl_FragColor = vec4(mix(horizon, top, pow(smoothstep(0.02, 0.75, h), 0.7)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(4500, 24, 16), material);
  m.renderOrder = -1;
  m.frustumCulled = false;
  return m;
}
