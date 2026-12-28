/** The slice of land the camera can see, from above, so nothing behind it is drawn. */

const RAD = Math.PI / 180;
const TURN = 7 * RAD; // how far the camera may turn before a new slice is needed
const MOVE = 3; // metres it may move
const SLACK = 1.5; // metres added around everything that is tested

export class Eyeline {
  private x = Infinity;
  private y = Infinity;
  private heading = 0;
  private half = 0;
  /** Goes up whenever the slice changes. */
  version = 0;

  /**
   * Call every frame with where the camera is, in metres east and north, where it looks, and half its width of view.
   * All angles in radians.
   */
  aim(x: number, y: number, heading: number, half: number): void {
    const turned = Math.abs(Math.atan2(Math.sin(heading - this.heading), Math.cos(heading - this.heading)));
    if (Math.hypot(x - this.x, y - this.y) < MOVE && turned < TURN && Math.abs(half - this.half) < 0.02) return;
    Object.assign(this, { x, y, heading, half });
    this.version++;
  }

  /** Whether any of a circle on the ground is in the slice, or could be before the next one. */
  sees(x: number, y: number, radius: number): boolean {
    const dx = x - this.x;
    const dy = y - this.y;
    const r = radius + MOVE + SLACK;
    const away = Math.hypot(dx, dy);
    if (away <= r) return true;
    const off = Math.abs(Math.atan2(dy * Math.cos(this.heading) - dx * Math.sin(this.heading),
      dx * Math.cos(this.heading) + dy * Math.sin(this.heading)));
    return off - Math.asin(r / away) < this.half + TURN;
  }

  /** The same for a shadow that reaches from a foot at x, y over `sx`, `sy` metres. */
  seesShadow(x: number, y: number, sx: number, sy: number, radius: number): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(sx, sy) / (radius * 1.5)));
    for (let i = 0; i <= steps; i++) if (this.sees(x + (sx * i) / steps, y + (sy * i) / steps, radius)) return true;
    return false;
  }
}
