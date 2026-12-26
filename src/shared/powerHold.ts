const EASE_FLOOR = 0.5; // share of the target when setting off, so the pedals can be turned
const EASE_SECONDS = 6;

/** Eases a held power back in after a stop, because full load from a standstill locks the pedals. */
export class Easing {
  private share = EASE_FLOOR;

  tick(dt: number, pedalling: boolean): void {
    this.share = pedalling ? Math.min(1, this.share + ((1 - EASE_FLOOR) * dt) / EASE_SECONDS) : EASE_FLOOR;
  }

  of(watts: number): number { return Math.round(watts * this.share); }
}

export const LOCK_STEP = 5;
const LOCK_RANGE = { min: 50, max: 1000 };

/** A power the rider has asked the trainer to hold on an ordinary ride, instead of the hills. */
export class PowerLock {
  /** Null while the trainer follows the road. */
  watts: number | null = null;
  private readonly easing = new Easing();

  /** Lock at the power being ridden, or at `fallback` when hardly pedalling; unlock if already locked. */
  toggle(power: number, fallback: number): void {
    this.watts = this.watts === null ? tidy(power >= LOCK_RANGE.min ? power : fallback) : null;
  }

  change(by: number): void { if (this.watts !== null) this.watts = tidy(this.watts + by); }

  tick(dt: number, input: { power: number; cadence: number }): void {
    this.easing.tick(dt, input.power > 0 || input.cadence > 0);
  }

  get command(): { watts: number } | null { return this.watts === null ? null : { watts: this.easing.of(this.watts) }; }
}

const tidy = (w: number) => Math.min(LOCK_RANGE.max, Math.max(LOCK_RANGE.min, Math.round(w / LOCK_STEP) * LOCK_STEP));
