import type { Point } from './solid';

const STEP = 8; // metres
const HALF_WIDTH = 17; // of a ski run drawn on the map as a line
const MOST = 2048; // squares each way

/** Ski runs as seen from above, on a grid of squares: 0 for woods, 255 for open snow or grass. */
export class RunMap {
  readonly x: number;
  readonly y: number;
  readonly step = STEP;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(lines: Point[][], fields: Point[][]) {
    const all = [...lines, ...fields].flat();
    const edge = 4 * STEP;
    this.x = Math.min(...all.map((p) => p[0])) - edge;
    this.y = Math.min(...all.map((p) => p[1])) - edge;
    this.width = Math.min(MOST, Math.ceil((Math.max(...all.map((p) => p[0])) + edge - this.x) / STEP));
    this.height = Math.min(MOST, Math.ceil((Math.max(...all.map((p) => p[1])) + edge - this.y) / STEP));
    this.data = new Uint8Array(this.width * this.height);
    for (const line of lines) for (let i = 1; i < line.length; i++) this.stroke(line[i - 1], line[i]);
    for (const field of fields) this.fill(field);
  }

  private stroke([ax, ay]: Point, [bx, by]: Point): void {
    const reach = HALF_WIDTH + STEP;
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
    const from = (v: number, o: number) => Math.max(0, Math.floor((v - reach - o) / STEP));
    const to = (v: number, o: number, n: number) => Math.min(n - 1, Math.ceil((v + reach - o) / STEP));
    for (let j = from(Math.min(ay, by), this.y); j <= to(Math.max(ay, by), this.y, this.height); j++) {
      for (let i = from(Math.min(ax, bx), this.x); i <= to(Math.max(ax, bx), this.x, this.width); i++) {
        const x = this.x + (i + 0.5) * STEP;
        const y = this.y + (j + 0.5) * STEP;
        const f = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len2));
        const d = Math.hypot(x - ax - f * (bx - ax), y - ay - f * (by - ay));
        const v = 255 * Math.min(1, Math.max(0, (HALF_WIDTH + STEP / 2 - d) / STEP));
        const k = j * this.width + i;
        this.data[k] = Math.max(this.data[k], v);
      }
    }
  }

  private fill(field: Point[]): void {
    for (let j = 0; j < this.height; j++) {
      const y = this.y + (j + 0.5) * STEP;
      const cuts: number[] = [];
      field.forEach(([ax, ay], i) => {
        const [bx, by] = field[(i + 1) % field.length];
        if (ay > y !== by > y) cuts.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      });
      cuts.sort((a, b) => a - b);
      for (let c = 0; c + 1 < cuts.length; c += 2) {
        const last = Math.min(this.width - 1, Math.round((cuts[c + 1] - this.x) / STEP - 0.5));
        for (let i = Math.max(0, Math.round((cuts[c] - this.x) / STEP - 0.5)); i <= last; i++) this.data[j * this.width + i] = 255;
      }
    }
  }

  /** 0 in the woods, 1 on a run. */
  at(x: number, y: number): number {
    const i = Math.floor((x - this.x) / STEP);
    const j = Math.floor((y - this.y) / STEP);
    return i < 0 || j < 0 || i >= this.width || j >= this.height ? 0 : this.data[j * this.width + i] / 255;
  }
}
