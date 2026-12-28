import * as THREE from 'three';
import { both, FRONT, loft, REAR, type V } from './shapes';

export type Bars = 'round' | 'flared' | 'aero' | 'v' | 'triathlon' | 'steel';
export interface Model {
  bars: Bars;
  /** Half depth and half width of the seat post. */
  post: [number, number];
  postLow: V;
  /** Radius where each rim ends, front and rear; 0 is a solid disc. */
  rims: [number, number];
  /** On both tubes, on the down tube and behind the saddle, only behind the saddle, only on the down tube, or nowhere. */
  bottles: 'two' | 'one' | 'box' | 'down' | 'none';
  /** Half the width of the tyres. */
  tyre?: number;
  /** Bare metal rims, hubs and cassette side. */
  metal?: boolean;
  /** A front wheel with three wide blades instead of wire spokes. */
  blades?: boolean;
  /** Mudguards, a rack and bags. */
  luggage?: boolean;
  frame: (add: (g: THREE.BufferGeometry, dark?: boolean) => void) => void;
}

export const chainstays = (add: Parameters<Model['frame']>[0], depth: number, dark = false) => both((z) =>
  add(loft([[0.01, 0.272, z * 0.026, depth * 1.35, 0.011], [-0.14, 0.284, z * 0.041, depth, 0.0085],
    [REAR[0], REAR[1], z * 0.066, depth * 0.85, 0.0075]], 2.4), dark));
export const fork = (add: Parameters<Model['frame']>[0], depth: number, width: number, dark = false) => {
  both((z) => add(loft([[0.45, 0.722, z * 0.01, depth * 1.25, 0.018], [0.468, 0.668, z * 0.037, depth * 1.15, width],
    [0.525, 0.5, z * 0.05, depth, width], [FRONT[0], FRONT[1] - 0.006, z * 0.056, depth * 0.62, width * 0.8]], 2.3), dark));
  add(loft([[0.452, 0.7, -0.04, 0.028, 0.017], [0.452, 0.713, 0, 0.032, 0.021], [0.452, 0.7, 0.04, 0.028, 0.017]], 2.2, [0, 1, 0]), dark);
};
