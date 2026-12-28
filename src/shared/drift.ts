import type { Ride } from './rides';
import { perSecond, weighted } from './training';

/**
 * How far heart rate drifts up at the same power: heartbeats per watt in the second half of a steady ride
 * against the first half. Other programs call it aerobic decoupling, or Pw:Hr.
 */

const WARM_UP = 600; // seconds: heart rate climbs to its level here, which is not fatigue
/** Seconds of riding needed after the warm-up. Drift takes time to show. */
export const DRIFT_SECONDS = 2400;
const EASED = 0.85; // two minutes below this share of the average are a cool-down
const COOL_DOWN_MAX = 900; // more than this is slowing down, not cooling down
const STUCK = 180; // seconds on exactly the same number: a real heart varies
const MISSING_MAX = 0.1;
const STOPPED_MAX = 0.1;
const SURGES_MAX = 1.1; // weighted power over average power
const HALVES_APART_MAX = 0.05;
const HARD = 0.9; // share of FTP above which heart rate climbs in anyone

export interface DriftHalf { power: number; hr: number }
export type DriftReading =
  /** `drift` is a share: 0.05 for 5% more heartbeats per watt. `seconds` is the part of the ride it was measured over. */
  | { ok: true; drift: number; seconds: number; halves: [DriftHalf, DriftHalf] }
  /** `amount` is the share that was missing, stopped, or by which the second half was harder (+) or easier (-). */
  | { ok: false; why: 'noHeart' | 'short' | 'hard' | 'surges' }
  | { ok: false; why: 'gaps' | 'stopped' | 'uneven'; amount: number };

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);

/** Heart rate with zero wherever the monitor kept repeating one number. */
function withoutStuck(hr: number[]): number[] {
  const out = [...hr];
  for (let from = 0, i = 1; i <= hr.length; i++) {
    if (hr[i] === hr[from]) continue;
    if (i - from >= STUCK) out.fill(0, from, i);
    from = i;
  }
  return out;
}

export function heartDrift(ride: Pick<Ride, 'samples' | 'finish' | 'ftp'>): DriftReading {
  const { samples, finish, ftp } = ride;
  const power = perSecond(samples);
  const hr = withoutStuck(perSecond(samples, 'hr'));
  if (!hr.some((x) => x > 0)) return { ok: false, why: 'noHeart' };

  // What follows the finish line is cooling down, and so is easing off at the end of any other ride.
  let end = Math.min(power.length, finish ? Math.round(finish.seconds) : Infinity);
  const usual = mean(power.slice(WARM_UP, end));
  const earliest = end - COOL_DOWN_MAX;
  while (end > earliest && end > WARM_UP + DRIFT_SECONDS && mean(power.slice(end - 120, end)) < usual * EASED) end -= 10;
  const seconds = end - WARM_UP;
  if (seconds < DRIFT_SECONDS) return { ok: false, why: 'short' };

  const middle = WARM_UP + Math.floor(seconds / 2);
  const parts = [[WARM_UP, middle], [middle, end]];
  const missing = Math.max(...parts.map(([a, b]) => hr.slice(a, b).filter((x) => !(x > 0)).length / (b - a)));
  if (missing > MISSING_MAX) return { ok: false, why: 'gaps', amount: missing };

  const wall = perSecond(samples, 'wall');
  const stopped = (wall[end - 1] - wall[WARM_UP] - (seconds - 1)) / seconds;
  if (stopped > STOPPED_MAX) return { ok: false, why: 'stopped', amount: stopped };

  const watts = power.slice(WARM_UP, end);
  const effort = weighted(watts);
  if (!(effort > 0) || effort > mean(watts) * SURGES_MAX) return { ok: false, why: 'surges' };
  if (ftp && effort > ftp * HARD) return { ok: false, why: 'hard' };

  const [first, second] = parts.map(([a, b]) => ({ power: weighted(power.slice(a, b)), hr: mean(hr.slice(a, b).filter((x) => x > 0)) }));
  const apart = second.power / first.power - 1;
  if (!(Math.abs(apart) <= HALVES_APART_MAX)) return { ok: false, why: 'uneven', amount: apart };
  const whole = (x: DriftHalf) => ({ power: Math.round(x.power), hr: Math.round(x.hr) });
  return { ok: true, drift: second.hr / second.power / (first.hr / first.power) - 1, seconds, halves: [whole(first), whole(second)] };
}

/** Up to 5% is the usual mark of good endurance for the effort and length of the ride. */
export const DRIFT_STEADY = 0.05;
export const driftLevel = (drift: number): 'steady' | 'some' | 'much' =>
  (drift <= DRIFT_STEADY ? 'steady' : drift <= 0.1 ? 'some' : 'much');

export interface DriftPoint { startedAt: string; drift: number; seconds: number; halves: [DriftHalf, DriftHalf] }

/** The readings of the last half year, oldest first. Try-outs without a trainer do not count. */
export function driftHistory(rides: { startedAt: string; demo: boolean; drift?: DriftReading }[], now = new Date(),
  days = 182): DriftPoint[] {
  const since = now.getTime() - days * 86400_000;
  return rides.flatMap(({ startedAt, demo, drift: r }) => (!demo && r?.ok && Date.parse(startedAt) >= since
    ? [{ startedAt, drift: r.drift, seconds: r.seconds, halves: r.halves }] : []))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
