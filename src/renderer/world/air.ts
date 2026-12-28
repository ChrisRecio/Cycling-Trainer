import type * as THREE from 'three';
import { WHEEL_R, WHEELS } from './bike';
import type { Ground } from './ground';
import { Leaves, Pollen, Snow, Spray } from './particles';
import { Rain } from './rain';
import { look } from './season';
import type { Placed } from './shown';
import { light } from './sky';

interface Point { x: number; y: number; z: number }

/** Everything small that hangs or falls in the air. */
export class Air {
  readonly meshes: THREE.Object3D[];
  private readonly rain: Rain | null;
  private readonly spray: Spray | null;
  private readonly pollen: Pollen | null;
  private readonly leaves: Leaves | null;
  private readonly snow: Snow | null;
  private woods = 0;

  /** `full` adds what only looks nice: spray, pollen and falling leaves. */
  constructor(private readonly ground: Ground, full: boolean) {
    this.rain = light.wet ? new Rain() : null;
    this.spray = full && light.wet ? new Spray(WHEELS, WHEEL_R) : null;
    this.pollen = full && light.beams ? new Pollen() : null;
    this.leaves = full && look.falling ? new Leaves() : null;
    this.snow = light.snowing ? new Snow() : null;
    this.meshes = this.parts.map((p) => p.mesh);
  }

  /** `near` is where the camera or the rider is, and `wheels` the riders on the road, the nearest first. */
  update(near: Point, me: Placed, dt: number, seconds: number, frame: number, wheels: { group: THREE.Object3D; speed: number }[]): void {
    this.rain?.update(near, dt);
    this.pollen?.update(near, dt, seconds);
    this.snow?.update(near, dt, seconds);
    if (this.leaves) {
      const { ground } = this;
      if (frame % 30 === 1) this.woods = ground.forest(me.x, me.y, ground.sample(me.x, me.y).roadDistance + 15);
      this.leaves.update(near, dt, seconds, Math.min(1, this.woods * 0.5 * look.falling));
    }
    this.spray?.update(wheels, seconds);
  }

  dispose(): void { for (const p of this.parts) p.dispose(); }

  private get parts() { return [this.rain, this.spray, this.pollen, this.leaves, this.snow].filter((p) => p !== null); }
}
