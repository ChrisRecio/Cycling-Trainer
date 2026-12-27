import * as THREE from 'three';

/** One small shape drawn `count` times, each with four random numbers of its own. */
export function specks(count: number, corners: number[]): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  return g;
}

/** A box of air around the camera whose contents stay put in the world while the rider passes through. */
export class Adrift {
  private readonly moved = new THREE.Vector3();
  private last: { x: number; y: number; z: number } | null = null;

  /** `drift` receives how far the contents have moved, as a share of the box. */
  constructor(private readonly box: THREE.Vector3, private readonly drift: THREE.Vector3) {}

  /** `at` is where the rider is in the world, in metres: east, north and up. Returns the wind as the rider feels it. */
  move(at: { x: number; y: number; z: number }, dt: number, wind: THREE.Vector3): THREE.Vector3 {
    const felt = wind.clone();
    this.moved.addScaledVector(wind, dt);
    if (this.last && dt > 0) {
      const ride = new THREE.Vector3(at.x - this.last.x, at.z - this.last.z, -(at.y - this.last.y));
      if (ride.length() < 60 * dt + 1) { this.moved.sub(ride); felt.addScaledVector(ride, -1 / dt); }
    }
    this.last = { ...at };
    for (const k of ['x', 'y', 'z'] as const) {
      this.moved[k] = ((this.moved[k] % this.box[k]) + this.box[k]) % this.box[k];
      this.drift[k] = this.moved[k] / this.box[k];
    }
    return felt;
  }
}
