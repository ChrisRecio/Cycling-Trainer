import * as THREE from 'three';
import type { Ground } from './ground';
import { smoothstep } from './noise';

export const TILE = 320;
export const FAR_TILE = 1280;
/** Near tiles always reach at least this far, so far tiles can stop drawing here. */
export const NEAR_EDGE = 1500;

export interface LandTextures {
  grass: THREE.Texture; grassN: THREE.Texture; litter: THREE.Texture; litterN: THREE.Texture;
  rock: THREE.Texture; rockN: THREE.Texture; gravel: THREE.Texture; noise: THREE.Texture; rough: THREE.Texture;
}

/** Meadow tint, linear colour multiplied into the turf picture. `stone` tints open rock the same way, grey unless given. */
export const THEMES: Record<string, { grass: THREE.Color; dry: THREE.Color; canopy: THREE.Color; conifers: number; stone?: THREE.Color }> = {
  adirondack: { grass: new THREE.Color(0.72, 0.86, 0.5), dry: new THREE.Color(1.15, 1.02, 0.58), canopy: new THREE.Color(0.045, 0.085, 0.03), conifers: 0.5 },
  laurentian: { grass: new THREE.Color(0.78, 0.92, 0.5), dry: new THREE.Color(1.2, 1.08, 0.6), canopy: new THREE.Color(0.05, 0.095, 0.03), conifers: 0.42 },
  erie: { grass: new THREE.Color(0.8, 0.88, 0.52), dry: new THREE.Color(1.3, 1.14, 0.74), canopy: new THREE.Color(0.055, 0.095, 0.03), conifers: 0.12 },
  cascadia: { grass: new THREE.Color(0.66, 0.88, 0.48), dry: new THREE.Color(0.98, 0.98, 0.56), canopy: new THREE.Color(0.03, 0.07, 0.032), conifers: 0.72 },
  boreal: { grass: new THREE.Color(0.7, 0.84, 0.5), dry: new THREE.Color(1.1, 0.98, 0.58), canopy: new THREE.Color(0.034, 0.07, 0.03), conifers: 0.8 },
  redwood: { grass: new THREE.Color(0.86, 0.84, 0.48), dry: new THREE.Color(1.45, 1.15, 0.6), canopy: new THREE.Color(0.032, 0.066, 0.026), conifers: 0.78 },
  golden: { grass: new THREE.Color(1.5, 1.2, 0.62), dry: new THREE.Color(1.95, 1.5, 0.82), canopy: new THREE.Color(0.05, 0.068, 0.03), conifers: 0.12 },
  foothills: { grass: new THREE.Color(1.15, 1.08, 0.62), dry: new THREE.Color(1.7, 1.4, 0.86), canopy: new THREE.Color(0.036, 0.06, 0.032), conifers: 0.9 },
  lava: { grass: new THREE.Color(1.2, 1.1, 0.6), dry: new THREE.Color(1.8, 1.45, 0.8), canopy: new THREE.Color(0.04, 0.075, 0.028), conifers: 0.05, stone: new THREE.Color(0.24, 0.2, 0.18) },
};

/** The heights of a drawn tile, so grass can stand exactly on it. */
export interface HeightGrid { cells: number; size: number; height: Float32Array; road: Float32Array; forest: Float32Array; bare: Float32Array; roadHeight: Float32Array }

export type GridSpot = [height: number, road: number, forest: number, roadHeight: number, bare: number];

/** The land at a spot in the tile, following the drawn triangles. */
export function readGrid(g: HeightGrid, u: number, v: number, out: GridSpot): void {
  const n = g.cells + 1;
  const x = Math.min(g.cells - 1e-4, Math.max(0, u / g.size));
  const y = Math.min(g.cells - 1e-4, Math.max(0, v / g.size));
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const a = j * n + i;
  const at = (k: Float32Array) => (fx + fy < 1
    ? k[a] * (1 - fx - fy) + k[a + 1] * fx + k[a + n] * fy
    : k[a + n + 1] * (fx + fy - 1) + k[a + n] * (1 - fx) + k[a + 1] * (1 - fy));
  out[0] = at(g.height);
  out[1] = at(g.road);
  out[2] = at(g.forest);
  out[3] = at(g.roadHeight);
  out[4] = at(g.bare);
}

export function landGeometry(ground: Ground, ox: number, oy: number, tile: number, cells: number, drop = 0): { geometry: THREE.BufferGeometry; grid: HeightGrid } {
  const size = tile / cells;
  const n = cells + 1;
  const wide = cells + 3; // one extra sample each side, so slopes match across tiles
  const h = new Float32Array(wide * wide);
  const road = new Float32Array(n * n);
  const forest = new Float32Array(n * n);
  const bare = new Float32Array(n * n);
  const height = new Float32Array(n * n);
  const roadHeight = new Float32Array(n * n);
  const sink = size > 12 ? size * 0.07 : 0;
  for (let j = 0; j < wide; j++) {
    for (let i = 0; i < wide; i++) {
      const x = ox + (i - 1) * size;
      const y = oy + (j - 1) * size;
      const g = ground.sample(x, y, sink);
      h[j * wide + i] = g.height - drop;
      if (i > 0 && j > 0 && i < wide - 1 && j < wide - 1) {
        const k = (j - 1) * n + i - 1;
        road[k] = g.roadDistance;
        height[k] = g.height - drop;
        roadHeight[k] = g.roadHeight;
        forest[k] = ground.woods(x, y, g.roadDistance);
        bare[k] = g.lake ? 0 : ground.bare(x, y);
      }
    }
  }
  const total = n * n + 4 * n;
  const pos = new Float32Array(total * 3);
  const nor = new Int8Array(total * 4);
  const mix = new Uint8Array(total * 4);
  const index: number[] = [];
  const put = (k: number, i: number, j: number, down: number) => {
    const c = (j + 1) * wide + i + 1;
    pos.set([i * size, h[c] - down, -j * size], k * 3);
    const nx = h[c - 1] - h[c + 1];
    const nz = h[c + wide] - h[c - wide];
    const len = Math.hypot(nx, 2 * size, nz);
    nor.set([(nx / len) * 127, ((2 * size) / len) * 127, (nz / len) * 127, 0], k * 4);
    const steep = Math.hypot(nx, nz) / (2 * size);
    const a = j * n + i;
    mix.set([forest[a] * 255, smoothstep(0.55, 0.95, steep) * 255, smoothstep(9, 4.5, road[a]) * 255, bare[a] * 255], k * 4);
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) put(j * n + i, i, j, 0);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
    }
  }
  // A skirt hides cracks between tiles of different detail.
  let k = n * n;
  const fall = Math.max(6, size * 0.8);
  for (const [edge, at] of [[0, (t: number) => [t, 0]], [1, (t: number) => [cells, t]], [2, (t: number) => [cells - t, cells]], [3, (t: number) => [0, cells - t]]] as [number, (t: number) => number[]][]) {
    void edge;
    for (let t = 0; t <= cells; t++) {
      const [i, j] = at(t);
      put(k + t, i, j, fall);
      if (t === cells) continue;
      const [p, q] = at(t + 1);
      const a = j * n + i;
      const b = q * n + p;
      index.push(k + t, k + t + 1, a, k + t + 1, b, a);
    }
    k += n;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  geometry.setAttribute('cover', new THREE.BufferAttribute(mix, 4, true));
  geometry.setIndex(index);
  return { geometry, grid: { cells, size, height, road, forest, bare, roadHeight } };
}

/** Turf, forest floor and rock, mixed by the land itself and broken up so no pattern repeats in view. */
export function landMaterial(t: LandTextures, theme: (typeof THEMES)[string], far: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  const uniforms = {
    tGrass: { value: t.grass }, tGrassN: { value: t.grassN }, tLitter: { value: t.litter }, tLitterN: { value: t.litterN },
    tRock: { value: t.rock }, tRockN: { value: t.rockN }, tGravel: { value: t.gravel }, tNoise: { value: t.noise }, tRough: { value: t.rough },
    cGrass: { value: theme.grass }, cDry: { value: theme.dry }, cCanopy: { value: theme.canopy },
    cStone: { value: theme.stone ?? new THREE.Color(1, 1, 1) },
  };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 cover; varying vec4 vCover; varying vec2 vAt; varying float vUp; varying float vFar;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCover = cover; vAt = vec2(position.x, -position.z); vUp = normal.y;`)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFar = length(mvPosition.xyz);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tGrass, tGrassN, tLitter, tLitterN, tRock, tRockN, tGravel, tNoise, tRough;
        uniform vec3 cGrass, cDry, cCanopy, cStone;
        varying vec4 vCover; varying vec2 vAt; varying float vUp; varying float vFar;
        vec3 landBump; float landRough;`)
      .replace('#include <map_fragment>', `
        ${far ? `if (vFar < ${NEAR_EDGE.toFixed(1)}) discard;` : ''}
        // Turned and stretched a second time, so no pattern lines up across a hillside.
        vec2 vTurned = mat2(0.8, 0.6, -0.6, 0.8) * vAt;
        vec3 broad = texture2D(tNoise, vAt / 320.0).rgb * 0.6 + texture2D(tNoise, vTurned / 910.0).rgb * 0.4;
        vec3 mid = mix(texture2D(tNoise, vAt / 40.0 + 0.37).rgb, texture2D(tNoise, vTurned / 137.0).rgb, 0.25 + 0.5 * smoothstep(50.0, 220.0, vFar));
        vec3 fine = texture2D(tNoise, vAt / 6.4).rgb;
        float close = 1.0 - smoothstep(60.0, 260.0, vFar);
        // Two sizes of the same turf hide its repeat.
        vec3 turf = mix(texture2D(tGrass, vAt / 3.2).rgb, texture2D(tGrass, vTurned / 12.8 + 0.21, (1.0 - close) * 7.0).rgb, 0.35 + 0.65 * (1.0 - close));
        float dry = smoothstep(0.42, 0.72, broad.r * 0.6 + mid.g * 0.4);
        turf *= mix(cGrass, cDry, dry * 0.75) * (0.62 + 0.76 * mid.r);
        vec3 wood = texture2D(tLitter, vAt / 4.0, (1.0 - close) * 4.0).rgb * (1.0 + 0.7 * mid.g);
        // Ferns and seedlings green most of the forest floor.
        wood = mix(wood, turf * vec3(0.62, 0.8, 0.6), smoothstep(0.3, 0.6, fine.g * 0.45 + mid.b * 0.55) * 0.8);
        float woods = smoothstep(0.25, 0.6, vCover.r + (mid.g - 0.5) * 0.9 + (fine.b - 0.5) * 0.35);
        vec3 stone = texture2D(tRock, vAt / 6.4, (1.0 - close) * 4.0).rgb * mix(0.8, 1.15, mid.b) * cStone;
        // Steep ground greens over with distance; open rock and lava stay bare.
        stone = mix(stone, turf * 0.8, (1.0 - close) * smoothstep(0.35, 0.6, mid.g) * 0.8 * (1.0 - vCover.w));
        float bare = smoothstep(0.3, 0.6, max(vCover.g, vCover.w) + (mid.g - 0.5) * 0.8);
        float grit = smoothstep(0.35, 0.75, vCover.b + (mid.g - 0.5) * 0.7 + (fine.g - 0.5) * 0.5) * 0.8;
        vec3 land = mix(turf, wood, woods);
        land = mix(land, mix(vec3(0.16, 0.145, 0.12), texture2D(tGravel, vAt / 2.0).rgb, 0.45) * vec3(0.8, 0.76, 0.66), grit);
        land = mix(land, stone, bare);
        // Beyond the drawn trees, woodland reads as a rough dark canopy.
        float canopy = smoothstep(${far ? '0.0, 1.0' : '1050.0, 1350.0'}, vFar) * vCover.r;
        vec3 crowns = cCanopy * (0.5 + 1.0 * texture2D(tNoise, vAt / 80.0).b + 0.9 * (broad.g - 0.3));
        land = mix(land, crowns, canopy);
        diffuseColor.rgb *= land;
        vec2 bump = mix(texture2D(tGrassN, vAt / 3.2).xy, texture2D(tLitterN, vAt / 4.0).xy, woods);
        bump = mix(bump, texture2D(tRockN, vAt / 6.4).xy, bare) * 2.0 - 1.0;
        bump *= close;
        vec2 lump = (texture2D(tNoise, vAt / 80.0 + vec2(0.006, 0.0)).bb - vec2(texture2D(tNoise, vAt / 80.0).b, texture2D(tNoise, vAt / 80.0 + vec2(0.0, 0.006)).b)) * vec2(1.0, 1.0);
        landBump = vec3(bump + lump * canopy * 5.0, 0.0);
        landRough = mix(mix(texture2D(tRough, vAt / 3.2).r, texture2D(tRough, vAt / 4.0).g, woods), texture2D(tRough, vAt / 6.4).b, bare);
        landRough = mix(0.92, landRough, close);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = landRough;')
      .replace('#include <normal_fragment_maps>', `
        normal = normalize(normal + (viewMatrix * vec4(landBump.x, 0.0, -landBump.y, 0.0)).xyz);`)
      // Tree cover keeps most of the sky off the forest floor.
      .replace('#include <aomap_fragment>', `
        float shade = mix(1.0, 0.62, vCover.r * (1.0 - canopy));
        reflectedLight.indirectDiffuse *= shade; reflectedLight.indirectSpecular *= shade;
        float leafShade = mix(1.0, 0.42, vCover.r * smoothstep(90.0, 130.0, vFar) * (1.0 - canopy));
        reflectedLight.directDiffuse *= leafShade; reflectedLight.directSpecular *= 0.3 * leafShade;`);
  };
  m.customProgramCacheKey = () => `land${far}`;
  return m;
}
