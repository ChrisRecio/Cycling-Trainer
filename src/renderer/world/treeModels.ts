import * as THREE from 'three';
import { loadPack } from './assets';
import { look } from './season';
import { glsl, light } from './sky';

export const NEAR = 46; // metres: full models
export const TWIGS = 26; // metres: every twig and the relief of the bark, where leaves hide the loss of them farther off
export const MIDDLE = 125; // metres: light models, then pictures
export const BLEND = 9;

interface Kind { name: string; group: 'conifer' | 'broad' | 'bush'; bark: 'oak' | 'pine' | 'birch'; height: number; radius: number }
export interface Model extends Kind {
  wood: Record<'near' | 'far', THREE.BufferGeometry>;
  leaves: Record<'near' | 'far', THREE.BufferGeometry>;
}
export interface Tree {
  x: number;
  y: number;
  z: number;
  kind: number;
  scale: number;
  tall: number;
  turn: number;
  tint: number;
  seed: number;
}

export interface ForestAssets {
  models: Model[];
  leaves: THREE.Texture;
  bark: Record<string, THREE.Texture>;
  barkN: Record<string, THREE.Texture>;
}

export async function loadForest(texture: (name: string, color: boolean) => Promise<THREE.Texture>): Promise<ForestAssets> {
  const names = ['oak', 'pine', 'birch'];
  const [{ meta, arrays }, leaves, bark, barkN] = await Promise.all([
    loadPack<{ kinds: Kind[] }>('trees'), texture('leaves', true),
    Promise.all(names.map((n) => texture(`bark-${n}`, true))), Promise.all(names.map((n) => texture(`bark-${n}-normal`, false))),
  ]);
  const models = meta.kinds.map((k): Model => {
    const wood = (level: 'near' | 'far') => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arrays[`${k.name}.wood.position`], 3));
      g.setAttribute('normal', new THREE.BufferAttribute(arrays[`${k.name}.wood.normal`], 4, true));
      g.setAttribute('uv', new THREE.BufferAttribute(arrays[`${k.name}.wood.uv`], 2));
      g.setIndex(new THREE.BufferAttribute(arrays[`${k.name}.wood.${level}`], 1));
      return g;
    };
    const leaf = (level: 'near' | 'far') => {
      const at = (a: string) => arrays[`${k.name}.${level}.${a}`];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(at('position'), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(at('normal'), 4, true));
      g.setAttribute('uv', new THREE.BufferAttribute(at('uv'), 2, true));
      g.setAttribute('shade', new THREE.BufferAttribute(at('shade'), 1, true));
      g.setIndex(new THREE.BufferAttribute(at('index'), 1));
      return g;
    };
    return { ...k, wood: { near: wood(k.group === 'bush' ? 'far' : 'near'), far: wood('far') },
      leaves: { near: leaf('near'), far: leaf('far') } };
  });
  const by = (list: THREE.Texture[]) => Object.fromEntries(names.map((n, i) => [n, list[i]]));
  return { models, leaves, bark: by(bark), barkN: by(barkN) };
}

/** Broad-leaved trees and brush stand bare in winter. */
export const bare = (m: Model) => look.leaves === 'bare' && m.group !== 'conifer';

/** Light shining through leaves, seen when looking towards the sun. */
export const glow = (share: number) => `
  vec3 sunView = normalize((viewMatrix * vec4(${glsl(light.sun)}, 0.0)).xyz);
  float through = pow(max(0.0, dot(-normalize(vViewPosition), sunView)), 3.0) * 0.9 + 0.12;
  // less in the shade
  float reached = 0.25 + 0.75
      * clamp(dot(directLight.color, vec3(1.0)) / ${(light.sunPower * (light.sunColor.r + light.sunColor.g + light.sunColor.b)).toFixed(3)}, 0.0, 1.0);
  outgoingLight += diffuseColor.rgb * ${glsl(light.sunColor)} * ${(light.sunPower / 4.6).toFixed(3)} * reached * vec3(1.25, 1.35, 0.45)
    * through * leafLight * leafLight * ${share.toFixed(2)};`;

/** A fine dither swaps one level of detail for the next without a visible jump. */
export const DITHER = 'float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));';
