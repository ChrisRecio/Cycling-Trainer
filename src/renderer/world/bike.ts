import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BikeId } from '../../shared/bikes';
import { cranks, pedal } from './bike/cranks';
import { fittings } from './bike/fittings';
import type { Model } from './bike/model';
import { ROAD_MODELS } from './bike/roadModels';
import { paint } from './bike/shapes';
import { TRIATHLON_MODELS } from './bike/triathlonModels';
import { wheel } from './bike/wheel';

export { BB, CRANK_R, PEDAL_Z, WHEEL_R, WHEELS } from './bike/shapes';

function frame(model: Model): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  model.frame((g, dark) => parts.push(paint(g, dark ? 0x15171a : 0xffffff)));
  return mergeGeometries(parts);
}

const MODELS = { ...ROAD_MODELS, ...TRIATHLON_MODELS };
const modelOf = (id: BikeId): Model => MODELS[id];

export const hasAeroBars = (id: BikeId) => modelOf(id).bars === 'triathlon';

export interface BikeGeometry { frame: THREE.BufferGeometry; fittings: THREE.BufferGeometry; wheels: [front: THREE.BufferGeometry,
  rear: THREE.BufferGeometry]; cranks: THREE.BufferGeometry; pedal: THREE.BufferGeometry }

const made = new Map<BikeId, BikeGeometry>();
let turning: Pick<BikeGeometry, 'cranks' | 'pedal'> | null = null;

/** Built once per model, then shared by every rider on one. */
export function bikeGeometry(id: BikeId): BikeGeometry {
  const have = made.get(id);
  if (have) return have;
  const model = modelOf(id);
  turning ??= { cranks: cranks(), pedal: pedal() };
  const g: BikeGeometry = { frame: frame(model), fittings: fittings(model),
    wheels: [wheel(model.rims[0], model, model.blades), wheel(model.rims[1], model)], ...turning };
  made.set(id, g);
  return g;
}

/** Shared by everything on the bike that is not painted frame. */
export const partsMaterial = (() => {
  let material: THREE.MeshStandardMaterial | null = null;
  return () => {
    if (material) return material;
    material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 1, side: THREE.DoubleSide });
    material.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float metal; varying float vMetal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMetal = metal;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vMetal;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMetal;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.28, vMetal);');
    };
    return material;
  };
})();
