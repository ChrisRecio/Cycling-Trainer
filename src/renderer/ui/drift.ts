import { DRIFT_SECONDS, DRIFT_STEADY, driftHistory, driftLevel, heartDrift, type DriftPoint, type DriftReading } from '../../shared/drift';
import type { Ride } from '../../shared/rides';
import type { HistoryRide } from '../../shared/training';
import { fmt, h } from './dom';

const share = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;
const signed = (x: number) => fmt.pct(x).replace(/^−0\.0%/, '0.0%');
const NEEDED = `at least ${fmt.about(DRIFT_SECONDS + 600)} of steady riding with a heart rate monitor on`;

/** Why a ride gives no reading. */
function whyNot(r: DriftReading & { ok: false }): string {
  switch (r.why) {
    case 'noHeart': return 'No working heart rate monitor was worn on this ride, or it sent the same number all the time.';
    case 'short': return `The ride was too short. It takes ${NEEDED}, not counting the cool-down.`;
    case 'gaps': return `Heart rate was missing or stuck for ${share(r.amount)} of one half of the ride.`;
    case 'stopped': return 'You stopped for a good part of the ride, and your heart rate came down while you rested.';
    case 'surges': return 'The power went up and down too much. A steady ride gives a reading, and intervals or long descents do not.';
    case 'uneven': return `You rode the second half ${share(r.amount)} ${r.amount > 0 ? 'harder'
      : 'easier'} than the first, so the two cannot be compared.`;
    case 'hard': return 'The ride was close to your FTP or above it. Heart rate climbs in anyone at that effort, so it says nothing about endurance.';
  }
}

const VERDICT = {
  steady: 'Up to 5% means your endurance was good enough for this effort at this length.',
  some: 'Between 5 and 10% means this effort was wearing on you. Longer easy rides bring it down.',
  much: 'More than 10% means this effort was too much for this length of time, or you were hot or short of drink.',
};

/** The summary's word on how heart rate drifted. */
export function driftResult(ride: Ride): HTMLElement | null {
  if (ride.demo) return null;
  const r = heartDrift(ride);
  if (!r.ok) return h('div', { class: 'workout-result heart-drift' }, h('strong', {}, 'Heart rate drift: no reading'),
    h('p', {}, whyNot(r)));
  const [first, second] = r.halves;
  return h('div', { class: 'workout-result heart-drift' },
    h('strong', {}, `Heart rate drift: ${signed(r.drift)}`),
    h('p', {}, `First half ${first.power} W at ${first.hr} bpm, second half ${second.power} W at ${second.hr} bpm. ${VERDICT[driftLevel(r.drift)]}`),
    h('p', { class: 'small' },
      `How many more heartbeats each watt took in the second half, over ${fmt.about(r.seconds)} without the warm-up and cool-down. A warm room, too little drink or a bad night raise it too.`));
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const watts = (p: DriftPoint) => Math.round((p.halves[0].power + p.halves[1].power) / 2);
const bpm = (p: DriftPoint) => Math.round((p.halves[0].hr + p.halves[1].hr) / 2);

/** Drift over the last half year: a dot for each ride that gave a reading. */
export function driftPanel(rides: HistoryRide[]): HTMLElement {
  const points = driftHistory(rides);
  const about = h('p', { class: 'small' },
    'How much your heart rate rises at the same power from the first half of a steady ride to the second. Lower is better, and up to 5% means your endurance was good enough for that effort at that length. Compare rides of about the same length and power. For a long race, long rides at race effort say the most.');
  const panel = (...content: (HTMLElement | null)[]) =>
    h('section', { class: 'panel wide heart-drift' }, h('h3', {}, 'Heart rate drift, last 6 months'), ...content, about);
  if (!points.length) {
    const last = rides.filter((r) => !r.demo && r.drift).reduce<HistoryRide | null>((a, r) =>
      (a && a.startedAt > r.startedAt ? a : r), null);
    return panel(h('p', {}, `No ride has given a reading yet. It takes ${NEEDED}.`),
      last?.drift && !last.drift.ok ? h('p', {}, `Your last ride, on ${day(last.startedAt)}: ${whyNot(last.drift)}`) : null);
  }

  const top = Math.max(0.1, Math.ceil(Math.max(...points.map((p) => p.drift)) / 0.05) * 0.05);
  const low = Math.min(0, Math.floor(Math.min(...points.map((p) => p.drift)) / 0.05) * 0.05);
  const y = (drift: number) => ((top - drift) / (top - low)) * 100;
  const from = Date.parse(points[0].startedAt);
  const span = Date.now() - from;
  const read = h('div', { class: 'legend' });
  const text = (p: DriftPoint) => [`${signed(p.drift)} on ${day(p.startedAt)}`,
    `${fmt.about(p.seconds)} at ${watts(p)} W and ${bpm(p)} bpm`];
  const show = (p: DriftPoint) => read.replaceChildren(...text(p).map((t) => h('span', {}, t)));
  const latest = points.at(-1)!;
  const back = () => show(latest);
  const levels = Array.from({ length: Math.round((top - low) / 0.05) + 1 }, (_, i) => low + i * 0.05);
  show(latest);
  return panel(read,
    h('div', { class: 'drift-plot', role: 'group', 'aria-label': 'Heart rate drift of each steady ride' },
      ...levels.map((v) => h('div', { class: Math.abs(v - DRIFT_STEADY) < 1e-6 ? 'level mark' : 'level', style: `top:${y(v)}%` },
        h('span', {}, `${Math.round(v * 100)}%`.replace('-', '−')))),
      ...points.map((p) => h('i', {
        tabindex: 0, role: 'img', 'aria-label': text(p).join(', '),
          style: `left:${span > 0 ? ((Date.parse(p.startedAt) - from) / span) * 100 : 100}%; top:${y(p.drift)}%`,
        onPointerenter: () => show(p), onFocus: () => show(p), onPointerleave: back, onBlur: back,
      }))),
    h('div', { class: 'ends' }, h('span', {}, day(points[0].startedAt)), h('span', {}, 'Today')),
    h('details', {}, h('summary', {}, 'Every reading'), h('table', {},
      h('thead', {}, h('tr', {}, ...['Date', 'Drift', 'Measured over', 'Power', 'Heart rate'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...[...points].reverse().map((p) => h('tr', {},
        h('td', {}, fmt.date(p.startedAt)), h('td', {}, signed(p.drift)), h('td', {}, fmt.about(p.seconds)), h('td', {}, `${watts(p)} W`),
          h('td', {}, `${bpm(p)} bpm`)))))));
}
