import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadPack, loadTexture } from './assets';
import { ridesTucked, type BikeId } from '../../shared/bikes';
import { HELMETS, JERSEYS, type HelmetId, type JerseyId } from '../../shared/riderLook';
import { atLevel } from './simplify';
import { BB, bikeGeometry, CRANK_R, hasAeroBars, partsMaterial, PEDAL_Z, WHEEL_R, WHEELS } from './bike';

/** A rider and road bike facing +X. The body comes from tools/graphics/build_riders.py. */

interface Leg { hip: number[]; knee: number[]; ankle: number[]; pitch: number }
interface RiderMeta {
  legs: Record<'L' | 'R', Leg>;
  l1: number;
  l2: number;
  ankle: [number, number];
  head: number[];
  /** Where the head goes in the tuck on the aero bars. */
  tuckHead: number[];
  headTilt: number;
  skull: { min: number[]; max: number[] };
  eyes: number[];
}

interface Body {
  meta: RiderMeta;
  geometry: THREE.BufferGeometry;
  helmets: Record<HelmetId, THREE.BufferGeometry>;
  glasses: THREE.BufferGeometry;
  hair: THREE.BufferGeometry | null;
  color: THREE.Texture;
  mask: THREE.Texture;
  bump: THREE.Texture;
}

export type RiderAssets = Record<'m' | 'f', Body>;

let loaded: Promise<RiderAssets> | null = null;

/** The rider bodies, read once and shared by the ride and the preview in Settings. */
export function loadRiders(): Promise<RiderAssets> {
  loaded ??= readRiders();
  loaded.catch(() => { loaded = null; });
  return loaded;
}

async function readRiders(): Promise<RiderAssets> {
  const load = async (key: 'm' | 'f'): Promise<Body> => {
    const [{ meta, arrays }, color, mask, bump] = await Promise.all([
      loadPack<RiderMeta>(`rider-${key}`), loadTexture(`rider-${key}-color`, { color: true, anisotropy: 8 }),
      loadTexture(`rider-${key}-mask`), loadTexture(`rider-${key}-bump`),
    ]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(arrays.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(arrays.normal, 3, true));
    geometry.setAttribute('uv', new THREE.BufferAttribute(arrays.uv, 2));
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(arrays.skin, 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(arrays.weight, 4, true));
    geometry.setIndex(new THREE.BufferAttribute(arrays.index, 1));
    geometry.morphAttributes.position = [new THREE.BufferAttribute(arrays.tuckPosition, 3)];
    geometry.morphAttributes.normal = [new THREE.BufferAttribute(arrays.tuckNormal, 3, true)];
    return { meta, geometry, helmets: Object.fromEntries(HELMETS.map(({ id }) => [id, helmet(meta, id)])) as Body['helmets'], glasses: glasses(meta), hair: key === 'f' ? ponytail(meta) : null, color, mask, bump };
  };
  const [m, f] = await Promise.all([load('m'), load('f')]);
  return { m, f };
}

/** Moves geometry made in the head's upright axes onto the posed head. */
const onHead = (g: THREE.BufferGeometry, m: RiderMeta) =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationZ((m.headTilt * Math.PI) / 180).setPosition(m.head[0], m.head[1], m.head[2]));

/** How open each helmet is, and how far its tail reaches back, in metres. */
const SHELLS: Record<HelmetId, { vents: number; tail: number }> = { road: { vents: 1, tail: 0 }, aero: { vents: 0, tail: 0.018 }, timetrial: { vents: 0, tail: 0.13 } };

function helmet(meta: RiderMeta, kind: HelmetId): THREE.BufferGeometry {
  const shell = SHELLS[kind];
  const { min, max } = meta.skull;
  const cx = (min[0] + max[0]) / 2 - 0.006;
  const rx = (max[0] - min[0]) / 2 + 0.024;
  const rz = Math.min(0.083, (max[2] - min[2]) / 2) + 0.022;
  const top = max[1] + 0.027;
  const base = max[1] - 0.112;
  const U = 144;
  const V = 44;
  const pos: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= V; j++) {
    for (let i = 0; i <= U; i++) {
      const a = (i / U) * Math.PI * 2;
      const b = (j / V) * Math.PI * 0.5;
      const ring = Math.pow(Math.sin(b), 0.9);
      const nx = Math.cos(a) * ring;
      const nz = Math.sin(a) * ring;
      const ny = Math.pow(Math.cos(b), 0.82);
      // Long vents between ribs that run from front to back.
      const lane = Math.abs(nz) * 3.6;
      const rib = Math.abs((lane % 1) - 0.5) * 2; // 1 on a rib, 0 mid-vent
      const breaks = Math.min(1, Math.abs(nx + 0.02 - 0.1 * Math.floor(lane)) / 0.07, Math.abs(nx - 0.55) / 0.05 + (nz * nz) * 2, Math.abs(nx + 0.58) / 0.05);
      const vent = THREE.MathUtils.smoothstep(0.62 - rib, 0, 0.16) * THREE.MathUtils.smoothstep(breaks, 0.55, 1)
        * THREE.MathUtils.smoothstep(ny, 0.12, 0.3) * THREE.MathUtils.smoothstep(0.93 - Math.abs(nx), 0, 0.08);
      // Smooth helmets keep three slots over the brow.
      const slot = THREE.MathUtils.smoothstep(0.022 - Math.abs(Math.abs(nz) - (Math.abs(nz) > 0.17 ? 0.34 : 0)), 0, 0.012)
        * THREE.MathUtils.smoothstep(nx, 0.6, 0.66) * THREE.MathUtils.smoothstep(0.88 - nx, 0, 0.05);
      const open = shell.vents ? vent : slot;
      const depth = 1 - open * 0.13;
      const tail = nx < 0 ? 1 + 0.1 * nx * nx * ny : 1;
      const drop = nx < 0 ? 0.024 * nx * nx : -0.012 * nx * nx; // lower over the nape, higher over the brow
      // A tail narrows to an edge along the rider's back.
      const reach = nx < 0 ? shell.tail * Math.pow(-nx, 2.2) : 0;
      const taper = 1 - (reach / 0.13) * 0.72;
      pos.push(cx + nx * rx * depth * tail - reach, base - drop - reach * 0.12 + (top - base) * ny * depth, nz * rz * depth * (shell.tail > 0.1 ? taper : 1));
      const k = 1 - open * 0.97;
      const trim = ny < 0.09 ? 0.12 : 1;
      col.push(k * trim, k * trim, k * trim);
    }
  }
  for (let j = 0; j < V; j++) {
    for (let i = 0; i < U; i++) {
      const p = j * (U + 1) + i;
      index.push(p, p + 1, p + U + 1, p + 1, p + U + 2, p + U + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return onHead(g, meta);
}

function glasses(meta: RiderMeta): THREE.BufferGeometry {
  const { max } = meta.skull;
  const eye = new THREE.Vector3(...meta.eyes).sub(new THREE.Vector3(...meta.head))
    .applyAxisAngle(new THREE.Vector3(0, 0, 1), (-meta.headTilt * Math.PI) / 180);
  const pos: number[] = [];
  const index: number[] = [];
  const U = 40;
  const V = 6;
  for (let j = 0; j <= V; j++) {
    for (let i = 0; i <= U; i++) {
      const a = ((i / U) * 2 - 1);
      const v = (j / V) * 2 - 1;
      const nose = Math.exp(-((a / 0.13) ** 2));
      const height = (v > 0 ? 0.02 : 0.024 * (1 - 0.6 * nose)) * Math.sqrt(1 - Math.pow(Math.abs(a), 5) * 0.72);
      const t = a * 1.22;
      pos.push(eye.x - 0.043 + Math.cos(t) * 0.076 - 0.004 * v * v, eye.y + 0.002 + v * height, Math.sin(t) * 0.0755);
    }
  }
  for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
    const p = j * (U + 1) + i;
    index.push(p, p + 1, p + U + 1, p + 1, p + U + 2, p + U + 1);
  }
  const lens = new THREE.BufferGeometry();
  lens.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  lens.setIndex(index);
  const arms = [-1, 1].map((s) => {
    const g = new THREE.BoxGeometry(0.095, 0.005, 0.003).translate(eye.x - 0.066, eye.y + 0.008, s * 0.0755);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    return g;
  });
  void max;
  const g = mergeGeometries([lens, ...arms]);
  g.computeVertexNormals();
  return onHead(g, meta);
}

function ponytail(meta: RiderMeta): THREE.BufferGeometry {
  const { min, max } = meta.skull;
  const y = max[1] - 0.15;
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(min[0] + 0.02, y, 0), new THREE.Vector3(min[0] - 0.03, y - 0.005, 0),
    new THREE.Vector3(min[0] - 0.075, y - 0.06, 0.004), new THREE.Vector3(min[0] - 0.09, y - 0.16, 0.012),
  ]);
  const g = new THREE.TubeGeometry(path, 20, 1, 16);
  const p = g.attributes.position;
  const c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const t = Math.floor(i / 17) / 20;
    path.getPointAt(t, c);
    const strand = 1 + 0.16 * Math.sin((i % 17) * 2.4 + t * 5);
    const r = 0.027 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.16 + t * 0.84)), 0.7) * strand;
    p.setXYZ(i, c.x + (p.getX(i) - c.x) * r, c.y + (p.getY(i) - c.y) * r, c.z + (p.getZ(i) - c.z) * r);
  }
  g.computeVertexNormals();
  g.deleteAttribute('uv');
  return onHead(g, meta);
}

export interface CyclistLook { jersey: number; accent?: number; design?: JerseyId; helmet?: HelmetId; helmetColor?: number; frame?: number; bike?: BikeId; skin?: number; hair?: number; female?: boolean; ghost?: boolean; shadows?: boolean }

const lensMaterial = new THREE.MeshStandardMaterial({ color: 0x33211a, metalness: 0.85, roughness: 0.12, side: THREE.DoubleSide });

/** Jerseys are cut from the shape of the rider: how far up the back a spot is, and how far out to the side. */
const DESIGNS = `
  vec2 spine = neck - hips;
  float up = dot(vWorn.xy - hips, spine) / dot(spine, spine);
  float side = vWorn.z;
  float arm = smoothstep(0.155, 0.17, abs(side));
  float w = fwidth(up) + 0.004;
  // The mask marks the cuffs, and a panel on the back that these designs replace.
  float trim = arm * kit.g / max(dyed, 0.01);
  float cut = 0.0;
  if (design < 0.5) cut = smoothstep(0.47 - w, 0.47 + w, up) * (1.0 - smoothstep(0.66 - w, 0.66 + w, up));
  else if (design < 1.5) cut = 1.0 - smoothstep(0.16 - w, 0.16 + w, up);
  else if (design < 2.5) cut = smoothstep(-w * 6.0, w * 6.0, sin(up * 34.0) * 0.5);
  else if (design < 3.5) { trim = 0.0; cut = smoothstep(-0.002, 0.002, side); }
  else if (design < 4.5) { float d = abs(up - 0.55 - side * 2.0); cut = (1.0 - smoothstep(0.13 - w, 0.13 + w, d)) * (1.0 - arm); }
  else if (design < 5.5) cut = 1.0 - smoothstep(0.12, 0.72, up);
  else cut = arm;
  trim = max(trim, cut);`;

function kitMaterial(body: Body, look: CyclistLook): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ map: body.color, bumpMap: body.bump, bumpScale: 2.2, roughness: 1 });
  const uniforms = {
    kitMask: { value: body.mask }, jersey: { value: new THREE.Color(look.jersey) },
    accent: { value: new THREE.Color(look.accent ?? 0x16191d) }, skinTone: { value: new THREE.Color(look.skin ?? 0xffffff) },
    design: { value: JERSEYS.findIndex((j) => j.id === (look.design ?? 'band')) },
    hips: { value: new THREE.Vector2(...body.meta.legs.L.hip) }, neck: { value: new THREE.Vector2(...body.meta.head) },
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorn = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorn; uniform float design; uniform vec2 hips, neck;\nuniform sampler2D kitMask; uniform vec3 jersey; uniform vec3 accent; uniform vec3 skinTone; float bareSkin;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 kit = texture2D(kitMask, vMapUv).rgb;
        bareSkin = kit.b;
        float dyed = kit.r + kit.g;
        ${DESIGNS}
        diffuseColor.rgb *= mix(vec3(1.0), mix(jersey, accent, trim), min(1.0, dyed * 1.15)) * mix(vec3(1.0), skinTone, kit.b);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.72, 0.5 - 0.16 * smoothstep(0.35, 0.8, sin(vWorn.x * 41.0 + vWorn.y * 23.0) * sin(vWorn.y * 57.0 - vWorn.z * 31.0)), bareSkin); // sweat shines in patches')
      // The knit of the cloth, close up.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 knit = vec2(vWorn.x + vWorn.y * 0.6, vWorn.z * 1.4 + vWorn.y * 0.8) * 1400.0;
        float fine = 1.0 - smoothstep(0.6, 2.2, max(fwidth(knit.x), fwidth(knit.y)));
        normal = normalize(normal + (viewMatrix * vec4(sin(knit.x + sin(knit.y)), 0.0, sin(knit.y), 0.0)).xyz * 0.16 * fine * (1.0 - bareSkin));`)
      // Light passes a little way into skin, which softens the edge of its shadows.
      .replace('#include <opaque_fragment>', `
        #if NUM_DIR_LIGHTS > 0
          float faces = dot(normal, directLight.direction);
          float lit = 0.3 + 0.7 * clamp(dot(directLight.color, vec3(1.0)) / max(0.001, dot(directionalLights[0].color, vec3(1.0))), 0.0, 1.0);
          // Red goes deepest, so it comes out furthest past the edge of the light.
          vec3 bled = clamp((faces + vec3(0.3, 0.17, 0.11)) / (1.0 + vec3(0.3, 0.17, 0.11)), 0.0, 1.0);
          outgoingLight += bareSkin * diffuseColor.rgb * RECIPROCAL_PI * directionalLights[0].color * lit * max(vec3(0.0), bled * bled - max(0.0, faces)) * vec3(0.8, 0.7, 0.62);
          // Thin edges, such as ears and fingers, glow with the sun behind them.
          float rim = pow(1.0 - max(0.0, dot(normal, geometryViewDir)), 3.0) * pow(max(0.0, -dot(geometryViewDir, directLight.direction)), 2.0);
          outgoingLight += bareSkin * diffuseColor.rgb * directionalLights[0].color * lit * rim * vec3(0.22, 0.08, 0.045);
        #endif
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'kit';
  return m;
}

/** Seconds to move between the grips and the aero bars. */
const TUCK_TIME = 1.1;

export class Cyclist {
  readonly group = new THREE.Group();
  private readonly lean = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];
  private readonly crank: THREE.Mesh;
  private readonly pedals: THREE.Mesh[] = [];
  private readonly bones: THREE.Bone[] = [];
  private readonly own: { dispose(): void }[] = [];
  private readonly meta: RiderMeta;
  private readonly body: THREE.SkinnedMesh;
  /** Helmet, glasses and hair, which move with the head. */
  private readonly headwear: THREE.Mesh[] = [];
  readonly canTuck: boolean;
  private readonly shapes: { mesh: THREE.Mesh; full: THREE.BufferGeometry }[] = [];
  private level = 0;
  private pedal: number;
  private roll = 0;
  /** 0 with hands on the hoods or grips, 1 tucked on the aero bars. */
  private tucked = 0;
  private wantsTuck = false;

  /** `pedal` is where the cranks start, in radians. */
  constructor(assets: RiderAssets, look: CyclistLook, pedal = Math.random() * 6) {
    this.pedal = pedal;
    const body = assets[look.female ? 'f' : 'm'];
    this.meta = body.meta;
    this.group.add(this.lean);
    const ghost = look.ghost ? this.keep(new THREE.MeshStandardMaterial({
      color: 0x9fe6ff, transparent: true, opacity: 0.38, emissive: 0x2a8fb0, emissiveIntensity: 0.6, depthWrite: false, roughness: 0.3,
    })) : null;
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material): THREE.Mesh => {
      const o = new THREE.Mesh(g, ghost ?? m);
      o.castShadow = o.receiveShadow = !!look.shadows;
      this.lean.add(o);
      return o;
    };
    const model = look.bike ?? 'climber';
    const bike = bikeGeometry(model);
    this.canTuck = hasAeroBars(model);
    const parts = partsMaterial();
    mesh(bike.frame, this.keep(new THREE.MeshPhysicalMaterial({ color: look.frame ?? 0x23272d, vertexColors: true, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.08 })));
    mesh(bike.fittings, parts);
    WHEELS.forEach((x, i) => {
      const w = mesh(bike.wheels[i ? 0 : 1], parts); // WHEELS starts at the back
      w.position.set(x, WHEEL_R, 0);
      this.wheels.push(w);
    });
    this.crank = mesh(bike.cranks, parts);
    this.crank.position.set(BB.x, BB.y, 0);
    for (let i = 0; i < 2; i++) this.pedals.push(mesh(bike.pedal, parts));
    this.headwear.push(mesh(body.helmets[look.helmet ?? 'road'], this.keep(new THREE.MeshPhysicalMaterial({ color: look.helmetColor ?? look.jersey, vertexColors: true, roughness: 0.45, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide }))));
    this.headwear.push(mesh(body.glasses, lensMaterial));
    if (body.hair) this.headwear.push(mesh(body.hair, this.keep(new THREE.MeshStandardMaterial({ color: look.hair ?? 0x4a3220, roughness: 0.6 }))));

    // Bones: the still upper body, then thigh, shin and foot for the left and right legs.
    const still = new THREE.Bone();
    this.bones.push(still);
    const inverses = [new THREE.Matrix4()];
    this.lean.add(still);
    for (const side of ['L', 'R'] as const) {
      const l = body.meta.legs[side];
      const angle = (a: number[], b: number[]) => Math.atan2(b[1] - a[1], b[0] - a[0]);
      for (const [at, turn] of [[l.hip, angle(l.hip, l.knee)], [l.knee, angle(l.knee, l.ankle)], [l.ankle, l.pitch]] as [number[], number][]) {
        const b = new THREE.Bone();
        b.position.set(at[0], at[1], at[2]);
        b.rotation.z = turn;
        b.updateMatrix();
        inverses.push(b.matrix.clone().invert());
        this.bones.push(b);
        this.lean.add(b);
      }
    }
    const rider = new THREE.SkinnedMesh(body.geometry, ghost ?? this.keep(kitMaterial(body, look)));
    rider.castShadow = rider.receiveShadow = !!look.shadows;
    rider.frustumCulled = false;
    this.lean.add(rider);
    const skeleton = this.keep(new THREE.Skeleton(this.bones, inverses));
    rider.bind(skeleton, new THREE.Matrix4());
    this.body = rider;
    this.lean.traverse((o) => { if (o instanceof THREE.Mesh) this.shapes.push({ mesh: o, full: o.geometry }); });
    this.animate(0, 0, 0);
  }

  /** Draws a lighter model when the rider is `away` metres from the camera. The steps are too small to see from there. */
  seenFrom(away: number): void {
    const edge = (at: number, from: number) => away > at * (this.level >= from ? 0.9 : 1); // no flicker at the edge
    const level = edge(48, 2) ? 2 : edge(15, 1) ? 1 : 0;
    if (level === this.level) return;
    this.level = level;
    for (const { mesh, full } of this.shapes) mesh.geometry = atLevel(full, level);
  }

  private keep<T extends { dispose(): void }>(x: T): T { this.own.push(x); return x; }

  /** `tuck` asks for the aero bars, on bikes that have them. */
  animate(dt: number, speed: number, cadence: number, tuck = false): void {
    this.wantsTuck = tuck;
    const goal = tuck && this.canTuck ? 1 : 0;
    this.tucked += Math.sign(goal - this.tucked) * Math.min(Math.abs(goal - this.tucked), dt / TUCK_TIME);
    const lean = THREE.MathUtils.smootherstep(this.tucked, 0, 1);
    this.body.morphTargetInfluences![0] = lean;
    const { head, tuckHead } = this.meta;
    for (const m of this.headwear) m.position.set((tuckHead[0] - head[0]) * lean, (tuckHead[1] - head[1]) * lean, 0);
    this.pedal -= (cadence / 60) * Math.PI * 2 * dt; // clockwise seen from the right-hand side
    this.roll -= (speed / WHEEL_R) * dt;
    for (const w of this.wheels) w.rotation.z = this.roll;
    this.crank.rotation.z = this.pedal;
    const { legs, l1, l2, ankle: foot } = this.meta;
    (['L', 'R'] as const).forEach((side, i) => {
      const a = this.pedal + (side === 'R' ? 0 : Math.PI);
      const px = BB.x + Math.cos(a) * CRANK_R;
      const py = BB.y + Math.sin(a) * CRANK_R;
      const pitch = (-14 - 9 * Math.sin(a)) * (Math.PI / 180);
      const ax = px + Math.cos(pitch) * foot[0] - Math.sin(pitch) * foot[1];
      const ay = py + Math.sin(pitch) * foot[0] + Math.cos(pitch) * foot[1];
      const [hx, hy] = legs[side].hip;
      const reach = Math.min(Math.hypot(ax - hx, ay - hy), l1 + l2 - 0.002);
      const aim = Math.atan2(ay - hy, ax - hx);
      const bend = Math.acos((l1 ** 2 + reach ** 2 - l2 ** 2) / (2 * l1 * reach));
      const thigh = aim + bend; // knees point forward
      const kx = hx + Math.cos(thigh) * l1;
      const ky = hy + Math.sin(thigh) * l1;
      const [t, s, f] = this.bones.slice(1 + i * 3, 4 + i * 3);
      t.rotation.z = thigh;
      s.position.x = kx;
      s.position.y = ky;
      s.rotation.z = Math.atan2(ay - ky, ax - kx);
      f.position.x = ax;
      f.position.y = ay;
      f.rotation.z = pitch;
      const p = this.pedals[i];
      p.position.set(px, py, side === 'R' ? PEDAL_Z : -PEDAL_Z);
      p.rotation.z = pitch;
    });
    // The bike rocks a little under each pedal stroke.
    this.lean.rotation.x = cadence > 0 ? Math.sin(this.pedal) * 0.012 : 0;
  }

  /** For riders nobody steers: on the aero bars whenever the road suits them. */
  cruise(dt: number, speed: number, cadence: number, grade: number): void {
    this.animate(dt, speed, cadence, ridesTucked(this.wantsTuck, speed, grade));
  }

  dispose(): void {
    for (const x of this.own) x.dispose();
  }
}
