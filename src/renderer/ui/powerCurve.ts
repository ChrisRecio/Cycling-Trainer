import type { Ride } from '../../shared/rides';
import { CURVE_SECONDS, curveBefore, rideStats, type HistoryRide } from '../../shared/training';
import { h, svg } from './dom';

export interface CurveLine { name: string; kind: 'ride' | 'before'; watts: number[] }

const length = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.round((s / 60) * 10) / 10} min` : `${s / 3600} h`);
const MARKS = [1, 5, 30, 60, 300, 1200, 3600, 10800];
/** Lengths worth naming when they are a new best. */
const NAMED = [5, 60, 300, 1200, 3600];
const [W, H] = [600, 170];

/** Best power for every length of time, longest to the right. Moving over it reads the values. */
export function curveChart(lines: CurveLine[]): HTMLElement {
  const count = Math.max(...lines.map((l) => l.watts.length));
  const across = (s: number) => Math.log(s) / Math.log(CURVE_SECONDS[count - 1]);
  const step = [50, 100, 200, 400].find((s) => Math.max(...lines.flatMap((l) => l.watts)) / s <= 5) ?? 500;
  const top = Math.ceil((Math.max(...lines.flatMap((l) => l.watts)) * 1.04) / step) * step;
  const y = (w: number) => H - (w / top) * H;

  const cursor = svg('line', { class: 'cursor', y1: 0, y2: H });
  const grid = Array.from({ length: top / step }, (_, i) => (i + 1) * step);
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img',
    'aria-label': `Best power by length of time: ${lines.map((l) => l.name).join(', ')}` },
    ...grid.map((w) => svg('line', { class: 'base', x1: 0, x2: W, y1: y(w), y2: y(w) })),
    ...lines.map((l) => svg('polyline', { class: l.kind,
      points: l.watts.map((w, i) => `${(across(CURVE_SECONDS[i]) * W).toFixed(1)},${y(w).toFixed(1)}`).join(' ') })), cursor);

  const read = h('div', { class: 'legend' });
  const show = (i: number) => {
    const x = String(across(CURVE_SECONDS[i]) * W);
    cursor.setAttribute('x1', x);
    cursor.setAttribute('x2', x);
    read.replaceChildren(...lines.map((l) => h('span', { class: l.kind },
      `${l.name} ${l.watts[i] === undefined ? '--' : `${l.watts[i]} W`}`)),
      h('span', {}, `over ${length(CURVE_SECONDS[i])}`));
  };
  const usual = Math.min(count - 1, CURVE_SECONDS.indexOf(300));
  chart.addEventListener('pointermove', (e) => {
    const r = chart.getBoundingClientRect();
    const at = (e.clientX - r.left) / r.width;
    let near = 0;
    for (let i = 1; i < count; i++) if (Math.abs(across(CURVE_SECONDS[i]) - at) < Math.abs(across(CURVE_SECONDS[near]) - at)) near = i;
    show(near);
  });
  chart.addEventListener('pointerleave', () => show(usual));
  show(usual);
  return h('div', { class: 'trend curve' }, read,
    h('div', { class: 'plot' }, chart, ...grid.map((w) => h('span', { class: 'level', style: `top:${(y(w) / H) * 100}%` }, `${w} W`))),
    h('div', { class: 'marks' }, ...MARKS.filter((s) => across(s) <= 1).map((s) =>
      h('span', { style: `left:${across(s) * 100}%; transform:translateX(${s === 1 ? 0 : across(s) > 0.97 ? -100 : -50}%)` }, length(s)))));
}

/** The ride's curve against the six weeks before it. */
export function rideCurve(ride: Ride, rides: HistoryRide[]): HTMLElement | null {
  const { curve } = rideStats(ride.samples);
  if (curve.length < 6 || !Math.max(...curve)) return null;
  const before = ride.demo ? [] : curveBefore(rides, ride.startedAt);
  const beaten = !before.length ? [] : NAMED.filter((s) => {
    const i = CURVE_SECONDS.indexOf(s as (typeof CURVE_SECONDS)[number]);
    return curve[i] > (before[i] ?? 0);
  });
  return h('div', { class: 'power-curve' },
    h('div', { class: 'curve-head' }, h('strong', {}, 'Power curve'),
      h('span', {}, beaten.length ? `Your best in six weeks for ${beaten.map(length).join(', ').replace(/, ([^,]*)$/, ' and $1')}` : '')),
    curveChart([...(before.length ? [{ name: 'Six weeks before', kind: 'before' as const, watts: before }] : []),
      { name: 'This ride', kind: 'ride', watts: curve }]),
    h('p', { class: 'small' }, 'The highest average power you held for each length of time.'));
}
