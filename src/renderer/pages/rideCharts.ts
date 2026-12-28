import { Course } from '../../shared/course';
import { interpolate, ridden, type Ride, rideTotals } from '../../shared/rides';
import { drawProfile, drawTrace } from '../ui/charts';
import { fmt, h } from '../ui/dom';

type Draw = (canvas: HTMLCanvasElement) => void;

/** The charts of a summary, drawn once they have a size and again when it changes. */
export class RideCharts {
  private readonly charts: [HTMLCanvasElement, Draw][] = [];

  /** A canvas that says in words what it shows. */
  canvas(label: string, draw: Draw): HTMLCanvasElement {
    const canvas = h('canvas', { role: 'img', 'aria-label': label });
    this.charts.push([canvas, draw]);
    return canvas;
  }

  readonly figure = (title: string, detail: string, draw: Draw): HTMLElement =>
    h('figure', {}, h('figcaption', {}, h('strong', {}, title), h('span', {}, detail)), this.canvas(`${title}, ${detail}`, draw));

  follow(el: HTMLElement): void {
    new ResizeObserver(() => { for (const [canvas, draw] of this.charts) draw(canvas); }).observe(el);
  }
}

/** Height, power, heart rate and speed along the road as it was ridden, so the way back after turning around follows the way out. */
export function rideFigures(ride: Ride, c: Course | undefined, charts: RideCharts): HTMLElement | null {
  const { samples: s } = ride;
  const totals = rideTotals(s);
  const along = ridden(s.d);
  const length = along.at(-1)!;
  if (length < 50) return null;
  const height = c && { lapLength: Infinity, elevation: (d: number) => c.elevation(interpolate(along, s.d, d)) };
  return h('div', { class: 'traces' },
    height && charts.figure('Elevation', `${fmt.height(ride.ascent)} climbed`, (v) => void drawProfile(v, height, 0, length)),
    charts.figure('Power', `average ${ride.avgPower} W, highest ${totals.maxPower} W`, (v) => drawTrace(v, along, s.power, '#ffc22e')),
    ride.avgHr
      ? charts.figure('Heart rate', `average ${ride.avgHr} bpm, highest ${totals.maxHr} bpm`,
        (v) => drawTrace(v, along, s.hr, '#ff8f77')) : null,
    charts.figure('Speed', `highest ${fmt.speed(totals.maxSpeed)} ${fmt.speedUnit()}`, (v) => drawTrace(v, along, s.speed, '#8fe9ff')),
    h('p', { class: 'small' }, `Left to right: the ${fmt.distU(ride.distance)} you rode.`));
}
