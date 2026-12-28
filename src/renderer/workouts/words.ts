import { dateOf, dayOf } from '../../shared/plans';
import { lengthOf, previewBlocks, wattsOf, type Step, type Target, type Workout } from '../../shared/workout';
import { fmt } from '../ui/dom';

export const STEP_NAMES: Record<Step['kind'], string> = {
  warmup: 'Warm-up', change: 'Ramp', steady: 'Steady', intervals: 'Intervals', cooldown: 'Cool-down', free: 'Free riding', ramp: 'Ramp',
};
export const duration = (s: number) => {
  const [m, rest] = [Math.floor(s / 60), s % 60];
  return [m ? `${m} min` : '', rest ? `${rest} s` : ''].filter(Boolean).join(' ') || '0 s';
};

export const today = () => dayOf(new Date());
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const shortDay = (day: string) => dateOf(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** The ramp test has no fixed length, so its estimate is rounded to minutes like the others. */
export function usualLength(w: Workout, ftp: number): string {
  const seconds = lengthOf(previewBlocks(w, ftp));
  return duration(Math.round(seconds / 60) * 60 || seconds);
}

/** One step of a workout in words. */
export function describe(s: Step, ftp: number): string {
  const p = (t: Target) => (t.unit === 'ftp' ? `${t.value}% (${wattsOf(t, ftp)} W)` : `${t.value} W`);
  switch (s.kind) {
    case 'warmup': case 'cooldown': case 'change': return `${duration(s.seconds)} from ${p(s.from)} to ${p(s.to)}`;
    case 'steady': return `${duration(s.seconds)} at ${p(s.target)}`;
    case 'free': return `${duration(s.seconds)} at your own effort`;
    case 'intervals': return `${s.repeat} × ${duration(s.on.seconds)} at ${p(s.on.target)}${
      s.off.seconds ? `, ${duration(s.off.seconds)} at ${p(s.off.target)} after each` : ''}`;
    case 'ramp': return `${s.start} W, then ${s.add} W more every ${fmt.time(s.seconds)} until you stop`;
  }
}
