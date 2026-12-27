/** How smoothly a ride was drawn, and how hard the graphics card worked for it. */
export interface PictureRecord {
  /** Frames a second over the whole ride, and during its slowest hundredth. */
  fps: number;
  low: number;
  /** Waits of more than 50 ms between two frames, which the eye sees as a stutter. */
  stutters: number;
  /** Seconds of riding that were drawn. */
  seconds: number;
  /** Milliseconds the graphics card worked on a frame, and its share of the time. Missing when it can't be timed. */
  cardMs?: number;
  busy?: number;
  /** Average sharpness, 1 for every pixel of the screen. */
  sharpness: number;
  width: number;
  height: number;
  card?: string;
}

const LONGEST = 1000; // ms; a longer gap means the window was hidden, not that the picture was slow
const STUTTER = 50;

/** Counts frames as they are drawn. */
export class FrameLog {
  private readonly gaps = new Uint32Array(LONGEST + 1); // by length in ms
  private frames = 0;
  private ms = 0;
  private stutters = 0;
  private card = 0;
  private cardFrames = 0;
  private sharp = 0;

  /** `gap` is the time since the frame before, in ms. */
  add(gap: number, sharpness: number): void {
    if (!(gap > 0) || gap > LONGEST) return;
    this.gaps[Math.round(gap)]++;
    this.frames++;
    this.ms += gap;
    this.sharp += sharpness;
    if (gap > STUTTER) this.stutters++;
  }

  addCard(ms: number): void { this.card += ms; this.cardFrames++; }

  record(screen: Pick<PictureRecord, 'width' | 'height' | 'card'>): PictureRecord | undefined {
    if (this.frames < 100) return undefined;
    // The time between frames that one frame in a hundred went over.
    let slow = LONGEST;
    for (let seen = 0; slow > 1; slow--) { seen += this.gaps[slow]; if (seen >= this.frames / 100) break; }
    const mean = this.ms / this.frames;
    const round = (x: number, digits: number) => Number(x.toFixed(digits));
    const cardMs = this.cardFrames ? this.card / this.cardFrames : 0;
    return {
      fps: round(1000 / mean, 1), low: round(1000 / slow, 1), stutters: this.stutters, seconds: Math.round(this.ms / 1000),
      ...(this.cardFrames && { cardMs: round(cardMs, 2), busy: round(Math.min(1, cardMs / mean), 2) }),
      sharpness: round(this.sharp / this.frames, 2), ...screen,
    };
  }
}
