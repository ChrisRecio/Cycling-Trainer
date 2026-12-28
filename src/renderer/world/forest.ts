import * as THREE from 'three';
import type { Eyeline } from './eyeline';
import type { Ground } from './ground';
import { hash, noise, smoothstep } from './noise';
import { leafColour, look, snowcapped } from './season';
import { light, ORDER } from './sky';
import { bare, BLEND, DITHER, type ForestAssets, glow, MIDDLE, type Model, NEAR, type Tree, TWIGS } from './treeModels';
import { TreePictures } from './treePictures';

/** Trees: full models near the road, lighter models behind them, and pictures of themselves far away. */

const BRUSH = 44; // metres from the road where brush fills the edge of the woods

const BRUSH_TINT = new THREE.Color(0.82, 0.8, 0.5);

const FADE_VERTEX = `
  vec3 stand = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vAway = length(stand.xz - cameraPosition.xz);`;
const fadeFragment = (from: number, to: number) => `${DITHER}
  float shown = ${from > 0 ? `smoothstep(${(from - BLEND).toFixed(1)}, ${from.toFixed(1)}, vAway)` : '1.0'};
  float gone = smoothstep(${(to - BLEND).toFixed(1)}, ${to.toFixed(1)}, vAway);
  if (dither >= shown || dither < gone) discard;`;

/** Whole trees at the wrong distance for their model are folded away before any pixels are drawn. */
const skip = (from: number, to: number) => `if (vAway > ${to.toFixed(1)} || vAway < ${(from - BLEND).toFixed(1)}) transformed = vec3(0.0);`;

const SWAY = `
  float reach = max(0.0, transformed.y) * 0.1;
  float wind = sin(time * 1.1 + stand.x * 0.05 + stand.z * 0.07) + 0.5 * sin(time * 2.3 + stand.x * 0.3);
  transformed.x += wind * reach * reach * 0.045;`;

/** `veil` is the leaves again, drawn first and unseen. */
interface Pool { wood: THREE.InstancedMesh; leaves: THREE.InstancedMesh; veil: THREE.InstancedMesh; count: number }

export class Forest {
  private readonly twigs = look.leaves === 'bare' ? NEAR : TWIGS;
  readonly near = new THREE.Group(); // models around the rider, placed like a tile
  private readonly pools: Record<'near' | 'far', Pool>[] = [];
  /** What the trees beyond the models are drawn with. */
  readonly far: TreePictures;
  private readonly time = { value: 0 };
  private slice = -1;

  constructor(private readonly a: ForestAssets, private readonly ground: Ground, private readonly conifers: number,
    renderer: THREE.WebGLRenderer) {
    const bark: Record<string, Record<string, THREE.Material>> = { near: {}, far: {} };
    for (const n of Object.keys(a.bark)) {
      a.bark[n].wrapS = a.bark[n].wrapT = a.barkN[n].wrapS = a.barkN[n].wrapT = THREE.RepeatWrapping;
      bark.near[n] = this.barkMaterial(n, 0, this.twigs);
      bark.far[n] = this.barkMaterial(n, this.twigs, MIDDLE);
    }
    const leaf = (level: 'near' | 'far', m: Model, veil = false) =>
      leaves[`${level}${veil || (look.leaves === 'turned' && m.group !== 'conifer')}${veil}`]
      ??= level === 'near' ? this.leafMaterial(0, NEAR, m, veil) : this.leafMaterial(NEAR, MIDDLE, m, veil);
    const leaves: Record<string, THREE.Material> = {};
    for (const m of a.models) {
      const pool = (level: 'near' | 'far', size: number): Pool => {
        const make = (g: THREE.BufferGeometry, mat: THREE.Material, veils?: THREE.InstancedMesh) => {
          const im = new THREE.InstancedMesh(g, mat, veils ? 0 : size);
          im.count = 0;
          im.frustumCulled = false;
          if (level === 'far') {
            // Trees out of view come last in the list and are drawn only for the shadows they throw into it.
            im.onBeforeShadow = () => { im.count = im.userData.all as number; };
            im.onBeforeRender = () => { im.count = im.userData.seen as number; };
          }
          if (veils) {
            im.instanceMatrix = veils.instanceMatrix;
            im.renderOrder = ORDER.veil;
          } else {
            // The light models throw every shadow, including those of the full ones.
            im.castShadow = level === 'far';
            im.receiveShadow = true;
            im.renderOrder = ORDER.near;
            im.setColorAt(0, new THREE.Color(1, 1, 1));
          }
          this.near.add(im);
          return im;
        };
        const l = make(m.leaves[level], leaf(level, m));
        return { wood: make(m.wood[level], bark[level][m.bark]), leaves: l, veil: make(m.leaves[level], leaf(level, m, true), l),
          count: size };
      };
      this.pools.push({ near: pool('near', 90), far: pool('far', 420) });
    }
    this.near.userData = { wx: 0, wy: 0 };
    this.far = new TreePictures(a, renderer);
  }

  tick(seconds: number): void { this.time.value = seconds; }

  private barkMaterial(name: string, from: number, to: number): THREE.Material {
    const m = new THREE.MeshStandardMaterial({ map: this.a.bark[name], normalMap: from ? null : this.a.barkN[name], roughness: 0.95,
      color: name === 'birch' ? 0xffffff : 0xb5aaa0 });
    m.onBeforeCompile = (s) => {
      s.uniforms.time = this.time;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vAway; uniform float time;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${FADE_VERTEX}\n${SWAY}\n${skip(from, to)}`)
        .replace('#include <color_vertex>', '');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAway;')
        .replace('#include <clipping_planes_fragment>', fadeFragment(from, to)).replace('#include <color_fragment>', '')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= 0.6;');
    };
    m.customProgramCacheKey = () => `bark${from}`;
    return snowcapped(m, 0.75, 0.1);
  }

  /**
   * Leaves lie many layers deep, and lighting those that others hide was the dearest part of the picture. So a crown is drawn twice:
   * first as a `veil`, which only finds out what is in front, and then in full where nothing hides it.
   */
  private leafMaterial(from: number, to: number, of: Model, veil: boolean): THREE.Material {
    const turned = look.leaves === 'turned' && of.group !== 'conifer';
    const m = new THREE.MeshStandardMaterial({ map: this.a.leaves, alphaTest: 0.42, alphaToCoverage: true, roughness: 0.68,
      side: THREE.DoubleSide,
      // a hair closer, so it never loses to its own veil
      ...(veil ? { colorWrite: false } : { depthWrite: false, polygonOffset: true, polygonOffsetUnits: -2 }) });
    m.onBeforeCompile = (s) => {
      s.uniforms.time = this.time;
      s.vertexShader = s.vertexShader.replace('#include <common>',
        '#include <common>\nattribute float shade; varying float vShade; varying float vAway; uniform float time;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${FADE_VERTEX}\n${SWAY}
          vShade = shade;
          transformed += 0.022 * sin(time * vec3(3.1, 2.7, 3.7) + position.zxy * 5.0 + stand.x) * shade;
          ${skip(from, to)}`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>',
        '#include <common>\nvarying float vShade; varying float vAway; float leafLight;')
        .replace('#include <clipping_planes_fragment>', fadeFragment(from, to))
        .replace('#include <map_fragment>', `#include <map_fragment>
          leafLight = vShade;
          diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, ${turned ? '0.0' : '0.8'});
          // Mipmaps thin leaves out with distance; this fills them in again.
          vec2 texel = fwidth(vMapUv) * 2048.0;
          diffuseColor.a *= 1.0 + 0.32 * max(0.0, log2(max(texel.x, texel.y)));`)
        // Every card is lit as part of the crown, whichever way it faces.
        .replace('#include <normal_fragment_begin>',
          'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;')
        .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= vShade; reflectedLight.indirectSpecular *= 0.35 * vShade;
          reflectedLight.directDiffuse *= 0.45 + 0.55 * vShade; reflectedLight.directSpecular *= 0.45;`)
        .replace('#include <opaque_fragment>', `${glow(0.85)}\n#include <opaque_fragment>`);
      // The veil needs the outline of the leaf and nothing after it.
      if (veil) s.fragmentShader = s.fragmentShader.replace(/(#include <alphatest_fragment>)[^]*$/,
        '$1\n  gl_FragColor = diffuseColor;\n}');
    };
    m.defines = { ...m.defines, DAPPLED: '' };
    m.customProgramCacheKey = () => `leaf${from}${turned}${veil}`;
    if (veil) return m;
    return snowcapped(m, 0.8, 0.22);
  }

  /* ---------- planting ---------- */

  /** The trees of a square of land. The same square always grows the same trees. */
  plant(ox: number, oy: number, tile: number): Tree[] {
    const out: Tree[] = [];
    const { models } = this.a;
    const conifers = models.flatMap((m, i) => (m.group === 'conifer' ? [i] : []));
    const broad = models.flatMap((m, i) => (m.group === 'broad' ? [i] : []));
    const bush = models.findIndex((m) => m.group === 'bush');
    const GRID = 8;
    for (let i = 0; i < tile / GRID; i++) {
      for (let j = 0; j < tile / GRID; j++) {
        const gx = Math.round(ox / GRID) + i;
        const gy = Math.round(oy / GRID) + j;
        const x = ox + (i + hash(gx, gy)) * GRID;
        const y = oy + (j + hash(gy, gx + 7)) * GRID;
        const r = hash(gx + 31, gy + 57);
        // Bare whatever the forest, so skip the sums, unless brush grows along the edge of the woods.
        const brush = r > 0.64 && r < 0.8;
        if (brush && !this.ground.roadside(x, y, BRUSH)) continue;
        const g = this.ground.sample(x, y);
        const forest = this.ground.forest(x, y, g.roadDistance);
        const edge = forest * (1 - forest) * 4;
        if (this.ground.open(x, y)) continue;
        if (brush && (forest < 0.35 || r > 0.64 + 0.13 * smoothstep(BRUSH, 20, g.roadDistance))) continue;
        const isBush = brush || r > 1 - 0.02 * (1 - this.ground.bare(x, y) * 0.8) - edge * 0.16;
        if (!isBush && r > 0.008 * this.ground.lone(x, y) + forest * 0.62) continue;
        if (g.roadDistance < (isBush ? 7.5 : 10.5 + 3 * hash(gx, gy + 3)) || g.lake) continue;
        const pines = smoothstep(0.25, 0.75, noise(x / 260, y / 260 + 8) * 0.75 + noise(x / 60 + 4, y / 60) * 0.25);
        const isConifer = hash(gx + 11, gy + 5) < pines * 2 * this.conifers * (forest > 0.3 ? 1 : 0.4);
        const pick = hash(gx, gy + 13);
        const kind = isBush ? bush : isConifer ? conifers[pick < 0.45 ? 0 : pick < 0.88 ? 1 : 2] : broad[Math.floor(pick * broad.length)];
        // Edge trees are younger; the deep forest stands tall.
        out.push({
          x, y, z: g.height - 0.12, kind, scale: (0.72 + 0.5 * hash(gx + 3, gy)) * (isBush ? 0.9 : 1), tall: 0.9 + 0.3 * hash(gy, gx),
          turn: hash(gx, gy + 91) * Math.PI * 2, tint: hash(gx + 5, gy + 2), seed: gx * 7919 + gy,
        });
      }
    }
    return out;
  }

  /** Refills the models around the rider with the trees that are in view. */
  gather(x: number, y: number, tiles: Iterable<Tree[]>, eye: Eyeline, far = false): void {
    if (this.slice === eye.version) return;
    this.slice = eye.version;
    this.near.userData.wx = x;
    this.near.userData.wy = y;
    const counts = this.pools.map(() => ({ wood: { near: 0, far: 0 }, leaves: { near: 0, far: 0 } }));
    const hidden: { t: Tree; part: 'wood' | 'leaves' }[] = [];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const c = new THREE.Color();
    // A little slack, because the camera sits away from the rider and moves between refills.
    const slack = far ? 26 : 9;
    // How far a shadow lies on the ground for each metre of height.
    const lean = { x: -light.sun.x / light.sun.y, y: light.sun.z / light.sun.y };
    const put = (t: Tree, part: 'wood' | 'leaves', level: 'near' | 'far') => {
      const pool = this.pools[t.kind][level];
      const n = counts[t.kind][part][level];
      if (n >= pool.count) return;
      m.compose(p.set(t.x - x, t.z, -(t.y - y)), q.setFromAxisAngle(up, t.turn), s.set(t.scale, t.scale * t.tall, t.scale));
      pool[part].setMatrixAt(n, m);
      counts[t.kind][part][level] = n + 1;
      if (part === 'wood') return;
      const { group } = this.a.models[t.kind];
      leafColour(group !== 'conifer', t.tint, t.seed, c);
      if (group === 'bush' && look.leaves !== 'turned') c.multiply(BRUSH_TINT);
      pool.leaves.setColorAt(n, c);
    };
    const around: { t: Tree; d: number }[] = [];
    for (const trees of tiles) {
      for (const t of trees) {
        const d = Math.hypot(t.x - x, t.y - y);
        if (d <= MIDDLE + slack) around.push({ t, d });
      }
    }
    // The nearest first, so they hide the others.
    for (const { t, d } of around.sort((a, b) => a.d - b.d)) {
      const { height, radius } = this.a.models[t.kind];
      const wide = radius * t.scale;
      const tall = height * t.scale * t.tall;
      const seen = eye.sees(t.x, t.y, wide);
      const shades = seen || eye.seesShadow(t.x, t.y, lean.x * tall, lean.y * tall, wide);
      for (const [part, edge] of [['wood', this.twigs], ['leaves', NEAR]] as const) {
        if (seen && d < edge + slack) put(t, part, 'near');
        if (seen && d > edge - BLEND - slack) put(t, part, 'far');
        else if (shades) hidden.push({ t, part });
      }
    }
    const seen = counts.map((n) => ({ wood: n.wood.far, leaves: n.leaves.far }));
    for (const { t, part } of hidden) put(t, part, 'far');
    this.pools.forEach((pool, i) => {
      for (const level of ['near', 'far'] as const) {
        pool[level].leaves.visible = pool[level].veil.visible = !bare(this.a.models[i]);
        for (const [im, part] of [[pool[level].wood, 'wood'], [pool[level].leaves, 'leaves'], [pool[level].veil, 'leaves']] as const) {
          im.count = counts[i][part][level];
          im.userData = { all: im.count, seen: level === 'far' ? seen[i][part] : im.count };
          im.instanceMatrix.needsUpdate = true;
          if (im.instanceColor) im.instanceColor.needsUpdate = true;
        }
      }
    });
  }

  dispose(): void { this.far.dispose(); }
}

