import * as THREE from 'three';
import { Shade } from './shade';
import type { Placed } from './shown';
import { light } from './sky';
import { fitShadow } from './sunlight';
import type { Viewpoint } from './viewpoint';

export const SHADOW_REACH = 85; // metres each side of a point ahead of the rider
const SHADOW_SLIDE = 5; // metres that point may move before the shadows are drawn anew around it

/** The sun and the shadows around the rider. */
export class Sun {
  readonly lamp = new THREE.DirectionalLight();
  readonly shade: Shade;
  /** Where the kept shadows are centred: east, up and south in the world. */
  private readonly centre = new THREE.Vector3(Infinity, 0, 0);
  private slice = -1;

  constructor(renderer: THREE.WebGLRenderer, soft: boolean, size: number) {
    this.lamp.color.copy(light.sunColor);
    this.lamp.intensity = light.sunPower;
    this.lamp.castShadow = true;
    const { shadow } = this.lamp;
    shadow.mapSize.set(size, size);
    fitShadow(shadow.camera, SHADOW_REACH);
    shadow.bias = soft ? 0 : -0.0004;
    shadow.normalBias = 0.04;
    shadow.radius = 1.6;
    this.shade = new Shade(renderer, this.lamp);
  }

  resize(size: number): void {
    const { shadow } = this.lamp;
    if (size === shadow.mapSize.x) return;
    shadow.mapSize.set(size, size);
    this.shade.reset();
  }

  /**
   * Centres the shadows ahead of the camera, in whole texels so their edges hold still. They stay there until the view
   * moves on, or the trees were chosen anew for another `slice` of land under a camera that stands still.
   */
  aim(me: Placed, { heading, away, view }: Viewpoint, slice: number): void {
    const h = heading ?? me.heading;
    const ahead = away ? 0 : view === 'side' ? 10 : SHADOW_REACH * 0.62;
    const at = new THREE.Vector3(me.x + Math.cos(h) * ahead, me.z, -me.y - Math.sin(h) * ahead);
    if (this.slice !== slice || at.distanceTo(this.centre) > SHADOW_SLIDE) {
      this.slice = slice;
      const right = new THREE.Vector3(0, 1, 0).cross(light.sun).normalize();
      const up = light.sun.clone().cross(right);
      const texel = (2 * SHADOW_REACH) / this.lamp.shadow.mapSize.x;
      for (const axis of [right, up]) {
        const along = at.dot(axis);
        at.addScaledVector(axis, Math.round(along / texel) * texel - along);
      }
      this.centre.copy(at);
      this.shade.stale();
    }
    const { target, position } = this.lamp;
    target.position.set(this.centre.x - me.x, this.centre.y - me.z, this.centre.z + me.y);
    position.copy(target.position).addScaledVector(light.sun, 260);
  }
}
