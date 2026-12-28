import * as THREE from 'three';
import { smoothstep } from '../noise';
import { snowy } from '../season';
import { paint, type Point } from '../solid';
import { CONCRETE, GLASS, STEEL, WHITE } from './paints';
import { type Drawing, Site, v } from './site';

interface Hill { from: [number, number]; to: [number, number]; inrun: number; table: number }

/** The two hills, by their real measurements. */
const JUMPS: Hill[] = [
  { from: [-73.9670377, 44.2548755], to: [-73.9632017, 44.2565601], inrun: 98, table: 95 },
  { from: [-73.9662932, 44.2548836], to: [-73.963069, 44.256401], inrun: 89, table: 87 },
];
const WIDE = 2.6; // metres from the middle of the track to its side

/** One jump, measured in metres along the hill from its tower. */
class Jump {
  private readonly a: Point;
  private readonly u: Point;
  private readonly long: number;
  private readonly turn: number;

  constructor(private readonly site: Site, private readonly to: Drawing, private readonly hill: Hill) {
    this.a = site.at(...hill.from);
    const b = site.at(...hill.to);
    this.long = Math.hypot(b[0] - this.a[0], b[1] - this.a[1]);
    this.u = [(b[0] - this.a[0]) / this.long, (b[1] - this.a[1]) / this.long];
    this.turn = Math.atan2(this.u[1], this.u[0]);
  }

  /** `t` metres along the hill from the tower and `s` to its left. */
  private world(t: number, s = 0): Point { return [this.a[0] + this.u[0] * t - this.u[1] * s, this.a[1] + this.u[1] * t + this.u[0] * s]; }
  private point(t: number, h: number, s = 0): THREE.Vector3 {
    const [x, y] = this.to.local(this.world(t, s));
    return v(x, h, y);
  }
  private land(t: number): number { return Math.max(...[0, 7, -7].map((s) => this.site.height(this.world(t, s)))); }

  draw(): void {
    const track = this.track();
    track.forEach((_, i) => this.trackPiece(track, i));
    this.tower(...track[track.length - 1]);
    this.landing();
    for (let t = -10; t < this.long; t += 22) this.site.ground.clear(this.world(t), 24);
  }

  /** The track from the table back up: 11 degrees at the edge, curving to 35. */
  private track(): [t: number, h: number][] {
    const { inrun, table } = this.hill;
    const track: [number, number][] = [[table, this.land(table) + 3]];
    for (let run = 0; run < inrun; run += 2) {
      const slope = (11 + 24 * Math.min(1, Math.max(0, run - 6.5) / 40)) * (Math.PI / 180);
      const [t, h] = track[track.length - 1];
      track.push([t - 2 * Math.cos(slope), h + 2 * Math.sin(slope)]);
    }
    return track;
  }

  /** Two metres of track with its walls, and the legs under it now and then. */
  private trackPiece(track: [number, number][], i: number): void {
    const { solid } = this.to;
    const p = (t: number, h: number, s: number) => this.point(t, h, s);
    const [t, h] = track[i];
    if (i + 1 < track.length) {
      const [t2, h2] = track[i + 1];
      solid.quad(p(t, h, WIDE), p(t, h, -WIDE), p(t2, h2, -WIDE), p(t2, h2, WIDE), snowy() ? WHITE : paint(0.6, 0.62, 0.6));
      for (const s of [-WIDE, WIDE]) solid.quad(p(t, h - 1.6, s), p(t2, h2 - 1.6, s), p(t2, h2 + 0.9, s), p(t, h + 0.9, s), CONCRETE);
      solid.quad(p(t, h - 1.6, -WIDE), p(t, h - 1.6, WIDE), p(t2, h2 - 1.6, WIDE), p(t2, h2 - 1.6, -WIDE), CONCRETE);
    }
    const foot = this.site.height(this.world(t)) - 3;
    if (i % 7 !== 3 || h - foot <= 6) return;
    for (const s of [-1, 1]) solid.beam(p(t, foot, s * (WIDE + (h - foot) * 0.05)), p(t, h - 1.4, s * (WIDE - 0.4)), 0.9, CONCRETE);
    for (let up = foot + 9; up < h - 4; up += 9) solid.beam(p(t, up, -WIDE), p(t, up, WIDE), 0.5, CONCRETE);
  }

  /** The tower with its lift, and the glazed deck where the jumpers start. */
  private tower(start: number, top: number): void {
    const { site, to: { local, solid, walls }, turn } = this;
    const foot = Math.min(site.height(this.world(start - 8)), site.height(this.world(start))) - 5;
    walls.box(...local(this.world(start - 4.2)), foot, top + 6, 7.4, 7.6, turn, CONCRETE);
    for (const s of [-1, 1]) walls.box(...local(this.world(start - 4.2, s * 4.1)), foot, top + 6, 2.2, 0.8, turn, paint(0.4, 0.38, 0.35));
    const [x, y] = local(this.world(start - 4.6));
    const edge = paint(0.36, 0.35, 0.33);
    walls.box(x, y, top + 3.2, top + 4.1, 11.6, 11.6, turn, edge);
    walls.box(x, y, top + 4.1, top + 8, 10.8, 10.8, turn, GLASS, 1);
    walls.box(x, y, top + 8, top + 9.2, 11.8, 11.8, turn, edge);
    solid.beam(v(x, top + 9, y), v(x, top + 17, y), 0.25, STEEL);
  }

  /** The landing hill: snow in winter, green plastic mats the rest of the year. */
  private landing(): void {
    const { hill: { table }, long, to: { solid } } = this;
    const p = (t: number, h: number, s: number) => this.point(t, h, s);
    const cover = snowy() ? paint(0.8, 0.84, 0.88) : paint(0.1, 0.19, 0.08);
    const strips: { t: number; h: number; w: number }[] = [];
    for (let t = table + 2; t < Math.min(long - 20, table + 235); t += 6) {
      strips.push({ t, h: this.land(t) + 0.7, w: 5 + 7 * smoothstep(table, table + 130, t) });
    }
    for (let i = 1; i < strips.length; i++) {
      const [a, b] = [strips[i - 1], strips[i]];
      solid.quad(p(a.t, a.h, a.w), p(a.t, a.h, -a.w), p(b.t, b.h, -b.w), p(b.t, b.h, b.w), cover);
      for (const s of [-1, 1]) {
        solid.quad(p(a.t, a.h - 7, s * (a.w + 3)), p(b.t, b.h - 7, s * (b.w + 3)), p(b.t, b.h, s * b.w), p(a.t, a.h, s * a.w), cover);
      }
    }
    const [{ t, h }] = strips;
    solid.quad(p(t, h - 6, -5), p(t, h - 6, 5), p(t, h, 5), p(t, h, -5), CONCRETE);
  }
}

/** The Olympic ski jumps beside the road into Lake Placid. */
export function skiJumps(site: Site, lodge: number[]): void {
  const base = site.at(-73.9667, 44.2549);
  if (!site.near(base)) return;
  site.glimpse(base, 1500, 7);
  site.place(base, 7000, (to) => {
    for (const hill of JUMPS) new Jump(site, to, hill).draw();
    const { local, walls } = to;
    // The judges' tower stands beside the bigger hill.
    const a = site.at(-73.9655, 44.2560);
    const h = site.height(a);
    const [x, y] = local(a);
    walls.box(x, y, h - 4, h + 13, 5, 7, 0.45, CONCRETE);
    walls.box(x, y, h + 6, h + 13, 5.6, 7.6, 0.45, WHITE, 0.8);
    site.building(walls, local, site.local(lodge), 6, paint(0.3, 0.22, 0.15), paint(0.09, 0.14, 0.11), 0.5, 3);
  });
}
