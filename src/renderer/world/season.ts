import * as THREE from 'three';
import type { Season } from '../../shared/timeOfYear';
import { hash, smoothstep } from './noise';

/** What the time of year does to the land. Every kind of country has its own seasons. */

type Leaves = 'green' | 'fresh' | 'turned' | 'bare';

export interface Look {
  season: Season;
  /** Broad-leaved trees and brush. */
  leaves: Leaves;
  /** Metres above the sea where snow starts to lie for good. Infinity where none lies, and -Infinity where it lies everywhere. */
  snowLine: number;
  /** How well the snow covers the ground, 0 to 1. */
  snowDeep: number;
  /** Colours multiplied into the summer meadow, its dry patches and the far woods. */
  grass: THREE.Color;
  dry: THREE.Color;
  canopy: THREE.Color;
  /** How long the grass stands, and the share of tufts in flower. */
  tall: number;
  flowers: number;
  /** What the turned leaves of this country look like, as light seen through them. */
  hues: THREE.Color[];
  /** How many leaves fall, and how many birds sing, against summer. */
  falling: number;
  birds: number;
  /** Multiplied into the light: how warm and how strong the colours are. */
  warm: THREE.Color;
  saturation: number;
  /** Light thrown back up by the ground. */
  ground: THREE.Color;
}

const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
const WHITE = c(1, 1, 1);

const SCARLET = c(2.9, 0.42, 0.16);
const ORANGE = c(3.4, 1.12, 0.14);
const GOLD = c(3.1, 1.85, 0.2);
const LEMON = c(2.7, 2.15, 0.34);
const RUST = c(1.7, 0.72, 0.24);
const LATE = c(1.05, 1.15, 0.36); // not turned yet

interface Climate { snowLine: number; snowDeep: number; evergreen?: boolean; hues: THREE.Color[]; wetWinter?: boolean }
const NORTH: Climate = { snowLine: -Infinity, snowDeep: 1, hues: [SCARLET, ORANGE, ORANGE, GOLD, GOLD, LEMON, RUST, LATE] };
const CLIMATES: Record<string, Climate> = {
  adirondack: NORTH, laurentian: NORTH,
  boreal: { ...NORTH, hues: [GOLD, GOLD, LEMON, ORANGE, SCARLET, LATE] },
  erie: { ...NORTH, snowDeep: 0.9, hues: [ORANGE, GOLD, RUST, RUST, SCARLET, LEMON, LATE] },
  foothills: { snowLine: -Infinity, snowDeep: 0.62, hues: [LEMON, GOLD, GOLD, GOLD, LATE] }, // the Front Range thaws between storms
  // By the Pacific, winter is green and wet down low and white up high.
  cascadia: { snowLine: 560, snowDeep: 1, hues: [GOLD, LEMON, GOLD, ORANGE, RUST, LATE], wetWinter: true },
  redwood: { snowLine: Infinity, snowDeep: 0, evergreen: true, hues: [], wetWinter: true },
  golden: { snowLine: 1050, snowDeep: 0.7, evergreen: true, hues: [], wetWinter: true },
};

const SUMMER: Look = {
  season: 'summer', leaves: 'green', snowLine: Infinity, snowDeep: 0, grass: WHITE, dry: WHITE, canopy: WHITE, tall: 1, flowers: 0.034,
  hues: [], falling: 1, birds: 1, warm: WHITE, saturation: 1, ground: c(0.12, 0.15, 0.08),
};

/** `dryHills` are places whose summer grass is straw, and turns green with the winter rain. */
export function lookOf(theme: string, season: Season): Look {
  const climate = CLIMATES[theme] as Climate | undefined;
  if (season === 'summer' || !climate) return { ...SUMMER, season }; // Kona's lava knows no seasons
  const { evergreen, wetWinter } = climate;
  const greenHills = theme === 'golden' ? { grass: c(0.5, 0.82, 0.66), dry: c(0.46, 0.74, 0.6) } : theme === 'redwood'
    ? { grass: c(0.78, 1.04, 0.86), dry: c(0.62, 0.86, 0.8) } : null;
  switch (season) {
    case 'spring': return {
      ...SUMMER, season, leaves: evergreen ? 'green' : 'fresh', grass: c(0.98, 1.12, 0.92), dry: c(0.72, 1.0, 0.82),
        canopy: evergreen ? WHITE : c(1.35, 1.4, 0.95),
      ...greenHills, tall: 0.85, flowers: 0.1, falling: 0, birds: 1.6, saturation: 1.02,
    };
    case 'autumn': return {
      ...SUMMER, season, leaves: evergreen ? 'green' : 'turned', hues: climate.hues,
      ...(evergreen ? {} : { grass: c(1.12, 0.96, 0.82), dry: c(1.16, 0.92, 0.72) }), tall: 0.9, flowers: 0.004,
      falling: evergreen ? 1 : 4, birds: 0.5, warm: c(1.025, 1, 0.965), saturation: 1.02,
        ground: evergreen ? SUMMER.ground : c(0.17, 0.125, 0.06),
    };
    default: {
      const white = climate.snowLine === -Infinity;
      return {
        ...SUMMER, season, leaves: evergreen ? 'green' : 'bare', snowLine: climate.snowLine, snowDeep: climate.snowDeep,
        grass: wetWinter ? c(0.92, 1.04, 0.95) : c(1.35, 1.08, 0.9), dry: wetWinter ? c(0.84, 0.94, 0.9) : c(1.25, 1.02, 0.9),
          ...greenHills,
        tall: white ? 0.75 : 0.65, flowers: 0, falling: 0, birds: 0.2,
        warm: white ? c(0.985, 1, 1.03) : WHITE, saturation: white ? 0.94 : 0.97,
        ground: white ? c(0.4, 0.44, 0.5).multiplyScalar(climate.snowDeep) : SUMMER.ground,
      };
    }
  }
}

/** The season of the ride being drawn. Set before a world is built, because its shaders are written from it. */
export let look: Look = lookOf('adirondack', 'summer');
export function setSeason(theme: string, season: Season): void { look = lookOf(theme, season); }

// Metres around the snow line where the cover thickens.
const BELOW = 90;
const ABOVE = 130;

/** Whether any snow lies on this ride. */
export const snowy = () => look.snowLine < Infinity;
/** How much of the ground is under snow at a height above the sea, 0 to 1. */
export const snowAt = (height: number) => (!snowy() ? 0 : look.snowLine === -Infinity ? 1
  : smoothstep(look.snowLine - BELOW, look.snowLine + ABOVE, height)) * look.snowDeep;


/**
 * Snow for the shaders, used by the land and by anything marked with `snowcapped`. `lies` tells how snowed under a spot is:
 * `level` is 1 for flat ground and 0 for a wall, and `rough` a random value that breaks up the edges.
 */
export const snowShader = (): string => (snowy() ? `
  const vec3 SNOW = vec3(0.56, 0.6, 0.655);
  float snowDeep() {
    ${look.snowLine === -Infinity ? 'float h = 1.0;' : `float h = smoothstep(${(look.snowLine - BELOW).toFixed(1)}, ${(look.snowLine + ABOVE).toFixed(1)}, vHaze.y + cameraPosition.y + worldAt.w);`}
    return h * ${look.snowDeep.toFixed(2)};
  }
  float snowLies(float level, float rough) {
    float deep = snowDeep();
    return smoothstep(0.0, 0.22, deep * 1.5 - rough * 0.72 - 0.16) * smoothstep(0.42, 0.72, level + (rough - 0.5) * 0.25);
  }` : '');

const DEFINE = 'SNOWCAP';

/**
 * Lets snow settle on the upper side of a material. `share` is how much of it stays, 0 to 1, and `lean` how much
 * steeper than usual it holds, as on branches.
 */
export function snowcapped<M extends THREE.MeshStandardMaterial>(m: M, share = 1, lean = 0): M {
  m.defines = { ...m.defines, [DEFINE]: share.toFixed(2), SNOWLEAN: lean.toFixed(2) };
  return m;
}

const chunk = THREE.ShaderChunk as Record<string, string>;
const original = chunk.lights_physical_fragment;

/** Writes the snow into every material made after this, following `installSunlight`. */
export function installSnow(): void {
  chunk.lights_physical_fragment = snowy() ? `
    #if defined(${DEFINE}) && defined(USE_FOG)
      float settled = snowLies(dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) + SNOWLEAN,
        fract(sin(dot(floor((vHaze.xz + cameraPosition.xz) * 3.0), vec2(12.9898, 78.233))) * 43758.5453) * (0.3 + SNOWLEAN)
          + 0.2) * ${DEFINE};
      diffuseColor.rgb = mix(diffuseColor.rgb, SNOW, settled);
      roughnessFactor = mix(roughnessFactor, 0.85, settled);
      metalnessFactor *= 1.0 - settled;
    #endif
    ${original}` : original;
}

/** The colour of one tree's leaves, multiplied into the picture of them, and whether they lost their own green first. */
export function leafColour(broad: boolean, tint: number, seed: number, out: THREE.Color): boolean {
  out.setRGB(0.8 + 0.34 * tint, 0.86 + 0.2 * tint, 0.84 + 0.04 * tint);
  if (!broad) return false;
  if (look.leaves === 'fresh') {
    // A few cherries and shadbushes are in blossom.
    if (hash(seed, 5) < 0.06) { out.setRGB(5.2, 4.3, 4.5); return true; }
    out.multiply(FRESH);
    return false;
  }
  if (look.leaves !== 'turned') return false;
  out.copy(look.hues[Math.floor(tint * 0.9999 * look.hues.length)]).multiplyScalar(0.78 + 0.5 * hash(seed, 3));
  return true;
}
const FRESH = c(1.32, 1.36, 0.72);
