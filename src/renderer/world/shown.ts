import type * as THREE from 'three';
import type { RideSession } from '../../shared/session';

/** What the world needs to know of a ride. A replay has this too. */
export type Shown =
  Pick<RideSession, 'course' | 'trail' | 'distance' | 'dir' | 'speed' | 'time' | 'running' | 'start' | 'line' | 'bots' | 'ghost'>
  & { input: Pick<RideSession['input'], 'power' | 'cadence'>; timer: Pick<RideSession['timer'], 'segments'> };

export interface Placed { x: number; y: number; z: number; heading: number; pitch: number }

/** Where a camera stands and what it looks at, in metres from the rider: east, up and south. */
export interface Shot { eye: THREE.Vector3; look: THREE.Vector3; fov: number }

export type View = 'chase' | 'rider' | 'side' | 'high';

/** Metres right of the centre line where you ride. */
export const LANE = 1.6;
