/** Decides how much to draw, so the picture stays smooth and the graphics card keeps some power to spare. */

/** One way of drawing. Every part can change during a ride without preparing anything anew. */
export interface Quality {
  /** Pixels drawn along each side of the picture, as a share of the screen's. */
  sharpness: number;
  /** Looks per pixel that smooth the edges. */
  samples: number;
  /** Pixels along each side of the shadow picture. */
  shadow: number;
  /** Share of the grass. */
  grass: number;
}

/** From the best to the lightest. Each step asks the card for clearly less than the one before. */
export const STEPS: Quality[] = [
  { sharpness: 1, samples: 4, shadow: 4096, grass: 1 },
  { sharpness: 1, samples: 4, shadow: 3072, grass: 0.7 },
  { sharpness: 1, samples: 2, shadow: 3072, grass: 0.6 },
  { sharpness: 0.88, samples: 2, shadow: 2048, grass: 0.5 },
  { sharpness: 0.77, samples: 2, shadow: 2048, grass: 0.4 },
  { sharpness: 0.67, samples: 2, shadow: 2048, grass: 0.35 },
  { sharpness: 0.55, samples: 2, shadow: 2048, grass: 0.3 },
];

/**
 * Milliseconds a frame may keep the card busy. At 72 frames a second, 11 ms is 79% of the time.
 * Cards slow their own clock down when they have little to do, and then every frame takes longer. So a long time
 * counts only once it has lasted, because a busy card speeds up again, and a middling one is no proof that there is no room.
 */
const MOST = 11;
const ROOM = 8.8;
const LASTING = 3; // looks in a row
const LOOK = 2; // seconds between decisions
const SLOW = 1 / 50; // seconds a frame, for cards that can't be timed
const SMOOTH = 1 / 57;
const PATIENCE = 40; // seconds before trying more detail again
const MOST_PATIENCE = 600;

export class Pace {
  step = 0;
  private age = 0;
  private sinceChange = 0;
  private frames = 0;
  private time = 0;
  private card: number[] = [];
  private patience = PATIENCE;
  private raised = false;
  private over = 0;

  constructor(private readonly steps = STEPS.length) {}

  /** Call every frame with the seconds since the last one, and the card's times that came in. True when the step changed. */
  tick(dt: number, card: number[]): boolean {
    if (dt <= 0 || dt > 0.25) return false; // paused, or the window was hidden
    this.age += dt;
    this.sinceChange += dt;
    this.time += dt;
    this.frames++;
    this.card.push(...card);
    if (this.age < LOOK) return false;
    const gap = this.time / this.frames;
    const cost = this.card.length > 5 ? this.card.sort((a, b) => a - b)[this.card.length >> 1] : null;
    this.age = this.time = this.frames = 0;
    this.card = [];
    this.over = cost !== null && cost > MOST ? this.over + 1 : 0;
    const late = gap > SLOW && (cost === null || cost > MOST); // when the card is quick, the processor is what is slow
    if (late || this.over >= LASTING) return this.move(cost !== null && cost > MOST * 1.6 ? 2 : 1);
    if (this.step && this.sinceChange > this.patience && (cost === null ? gap < SMOOTH : cost < ROOM)) return this.move(-1);
    return false;
  }

  private move(by: number): boolean {
    const next = Math.min(this.steps - 1, this.step + by);
    if (next === this.step) return false;
    // More detail that had to go again was too much, so wait longer before the next try.
    if (by > 0 && this.raised && this.sinceChange < 30) this.patience = Math.min(MOST_PATIENCE, this.patience * 3);
    this.raised = by < 0;
    this.step = next;
    this.sinceChange = this.over = 0;
    return true;
  }
}
