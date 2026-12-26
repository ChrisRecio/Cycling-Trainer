import type { Step, Target, Workout } from './workout';

const min = (m: number) => Math.round(m * 60);
const pct = (value: number): Target => ({ unit: 'ftp', value });
const watts = (value: number): Target => ({ unit: 'watts', value });
const warmup = (m: number, from = 45, to = 75): Step => ({ kind: 'warmup', seconds: min(m), from: pct(from), to: pct(to) });
const cooldown = (m: number, from = 60, to = 40): Step => ({ kind: 'cooldown', seconds: min(m), from: pct(from), to: pct(to) });
const steady = (m: number, p: number): Step => ({ kind: 'steady', seconds: min(m), target: pct(p) });
const intervals = (repeat: number, onMin: number, on: number, offMin: number, off: number): Step => ({
  kind: 'intervals', repeat, on: { seconds: min(onMin), target: pct(on) }, off: { seconds: min(offMin), target: pct(off) },
});

/** Workouts that come with the app. */
export const LIBRARY: Workout[] = [
  {
    id: 'ftp-20-minute', name: '20-minute FTP test', test: 'ftp20',
    description: 'Ride as hard as you can hold for 20 minutes. Your FTP becomes 95% of your average power. In the two hard efforts the trainer stays on an even slope, so set your power with your gears and legs.',
    steps: [
      warmup(10, 45, 75), intervals(3, 1, 100, 1, 50), steady(3, 50),
      { kind: 'free', seconds: min(5), label: 'Hard, to open the legs' }, steady(10, 50),
      { kind: 'free', seconds: min(20), label: '20-minute test', scored: true }, cooldown(8, 55, 40),
    ],
  },
  {
    id: 'ftp-ramp', name: 'Ramp FTP test', test: 'ramp',
    description: 'The trainer starts at 100 W and adds 20 W every minute until you cannot keep up. Your FTP becomes 75% of your best minute. When you are done, stop pedalling.',
    steps: [
      { kind: 'warmup', seconds: min(5), from: watts(60), to: watts(100) },
      { kind: 'ramp', start: 100, add: 20, seconds: 60 }, cooldown(6, 45, 35),
    ],
  },
  { id: 'recovery-30', name: 'Recovery spin', description: 'Easy legs the day after something hard.', steps: [warmup(5, 40, 50), steady(20, 52), cooldown(5, 50, 40)] },
  { id: 'endurance-45', name: 'Endurance 45', description: 'A shorter steady aerobic ride.', steps: [warmup(7, 45, 62), steady(33, 65), cooldown(5)] },
  { id: 'endurance-60', name: 'Endurance hour', description: 'Steady aerobic riding you could talk through.', steps: [warmup(8, 45, 65), steady(46, 68), cooldown(6)] },
  { id: 'endurance-90', name: 'Endurance 90', description: 'Steady aerobic riding with slightly firmer middle blocks.', steps: [warmup(10, 45, 65), intervals(3, 15, 72, 7, 64), steady(6, 64), cooldown(8)] },
  { id: 'tempo-3x8', name: 'Tempo 3 × 8', description: 'Comfortably hard, a good step up from endurance riding.', steps: [warmup(8), intervals(3, 8, 82, 3, 55), cooldown(6)] },
  { id: 'long-course-4x15', name: 'Long-course pace 4 × 15', description: 'Long blocks around full-distance triathlon effort, with short breaks.', steps: [warmup(10), intervals(4, 15, 76, 3, 55), cooldown(8)] },
  { id: 'long-course-3x25', name: 'Long-course pace 3 × 25', description: 'Longer blocks at full-distance effort. Practise eating and drinking as you would on the day.', steps: [warmup(10), intervals(3, 25, 76, 4, 55), cooldown(8)] },
  { id: 'long-course-3x35', name: 'Long-course pace 3 × 35', description: 'The longest race-effort ride here, a little over two hours.', steps: [warmup(10), intervals(3, 35, 75, 4, 55), cooldown(8)] },
  { id: 'sweet-spot-3x10', name: 'Sweet spot 3 × 10', description: 'A first step into sweet spot training.', steps: [warmup(10), intervals(3, 10, 88, 4, 55), cooldown(6)] },
  { id: 'sweet-spot-3x12', name: 'Sweet spot 3 × 12', description: 'Just under threshold: a lot of training for the tiredness it costs.', steps: [warmup(10), intervals(3, 12, 90, 4, 55), cooldown(6)] },
  { id: 'sweet-spot-3x15', name: 'Sweet spot 3 × 15', description: 'More time just under threshold.', steps: [warmup(10), intervals(3, 15, 90, 5, 55), cooldown(6)] },
  { id: 'threshold-3x10', name: 'Threshold 3 × 10', description: 'Efforts close to your FTP, short enough to hold steady.', steps: [warmup(12), intervals(3, 10, 98, 5, 50), cooldown(8)] },
  { id: 'threshold-2x20', name: 'Threshold 2 × 20', description: 'Two long efforts close to your FTP.', steps: [warmup(12), intervals(2, 20, 97, 6, 50), cooldown(8)] },
  {
    id: 'over-unders', name: 'Over-unders 3 × 9', description: 'Swing just over and just under your FTP without a rest.',
    steps: [warmup(10), intervals(3, 2, 92, 1, 106), steady(4, 50), intervals(3, 2, 92, 1, 106), steady(4, 50), intervals(3, 2, 92, 1, 106), cooldown(8)],
  },
  { id: 'vo2-5x3', name: 'VO2 max 5 × 3', description: 'Three-minute efforts well above your FTP.', steps: [warmup(12), intervals(5, 3, 115, 3, 50), cooldown(8)] },
  {
    id: 'thirty-thirties', name: '30/30s', description: 'Two sets of ten short, sharp efforts with equal rest.',
    steps: [warmup(12), intervals(10, 0.5, 125, 0.5, 50), steady(5, 50), intervals(10, 0.5, 125, 0.5, 50), cooldown(8)],
  },
];
