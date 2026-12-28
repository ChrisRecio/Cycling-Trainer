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

/** Workouts that come with the app, in the order they are listed. */
export const LIBRARY_GROUPS: { name: string; workouts: Workout[] }[] = [
  { name: 'FTP tests', workouts: [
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
  ] },
  { name: 'Easy and endurance', workouts: [
    { id: 'recovery-30', name: 'Recovery spin', description: 'Easy legs the day after something hard.',
      steps: [warmup(5, 40, 50), steady(20, 52), cooldown(5, 50, 40)] },
    { id: 'recovery-45', name: 'Recovery 45', description: 'Longer easy spinning. It should feel too easy.',
      steps: [warmup(5, 40, 50), steady(35, 52), cooldown(5, 50, 40)] },
    { id: 'openers', name: 'Openers', description: 'Short, brisk efforts for the day before a race.',
      steps: [warmup(12), intervals(4, 1, 100, 2, 50), intervals(3, 0.25, 150, 1.75, 50), cooldown(5)] },
    { id: 'endurance-45', name: 'Endurance 45', description: 'A shorter steady aerobic ride.',
      steps: [warmup(7, 45, 62), steady(33, 65), cooldown(5)] },
    { id: 'endurance-60', name: 'Endurance hour', description: 'Steady aerobic riding you could talk through.',
      steps: [warmup(8, 45, 65), steady(46, 68), cooldown(6)] },
    { id: 'endurance-75', name: 'Endurance 75', description: 'Steady aerobic riding for a day with a bit more time.',
      steps: [warmup(10, 45, 65), steady(58, 67), cooldown(7)] },
    { id: 'endurance-90', name: 'Endurance 90', description: 'Steady aerobic riding with slightly firmer middle blocks.',
      steps: [warmup(10, 45, 65), intervals(3, 15, 72, 7, 64), steady(6, 64), cooldown(8)] },
    { id: 'endurance-120', name: 'Endurance two hours', description: 'A long steady ride. Bring a drink and something to eat.',
      steps: [warmup(10, 45, 63), steady(102, 65), cooldown(8)] },
    { id: 'endurance-bursts', name: 'Endurance with bursts', description: 'Steady riding, with ten seconds hard every five minutes.',
      steps: [warmup(10, 45, 65), intervals(9, 4.75, 67, 0.25, 160), cooldown(8)] },
  ] },
  { name: 'Tempo and race pace', workouts: [
    { id: 'tempo-3x8', name: 'Tempo 3 × 8', description: 'Comfortably hard, a good step up from endurance riding.',
      steps: [warmup(8), intervals(3, 8, 82, 3, 55), cooldown(6)] },
    { id: 'tempo-2x20', name: 'Tempo 2 × 20', description: 'Long comfortably hard blocks.',
      steps: [warmup(10), intervals(2, 20, 80, 5, 55), cooldown(6)] },
    { id: 'tempo-rise', name: 'Tempo in three gears', description: 'Each block starts easy and finishes just under sweet spot.',
      steps: [warmup(8), steady(6, 76), steady(6, 80), steady(6, 85), steady(5, 55), steady(6, 76), steady(6, 80), steady(6, 85),
      cooldown(6)] },
    { id: 'half-distance-3x20', name: 'Half-distance pace 3 × 20', description: 'Blocks around half-distance triathlon effort.',
      steps: [warmup(10), intervals(3, 20, 83, 4, 55), cooldown(8)] },
    { id: 'long-course-4x15', name: 'Long-course pace 4 × 15',
      description: 'Long blocks around full-distance triathlon effort, with short breaks.',
      steps: [warmup(10), intervals(4, 15, 76, 3, 55), cooldown(8)] },
    { id: 'long-course-hills', name: 'Long-course pace with climbs',
      description: 'Race effort broken up by short climbs, as on the Lake Placid and Mont-Tremblant courses.',
      steps: [warmup(10), intervals(6, 9, 74, 2, 92), cooldown(8)] },
    { id: 'long-course-3x25', name: 'Long-course pace 3 × 25',
      description: 'Longer blocks at full-distance effort. Practise eating and drinking as you would on the day.',
      steps: [warmup(10), intervals(3, 25, 76, 4, 55), cooldown(8)] },
    { id: 'long-course-3x35', name: 'Long-course pace 3 × 35', description: 'The longest race-effort ride here, a little over two hours.',
      steps: [warmup(10), intervals(3, 35, 75, 4, 55), cooldown(8)] },
  ] },
  { name: 'Sweet spot', workouts: [
    { id: 'sweet-spot-4x8', name: 'Sweet spot 4 × 8', description: 'Shorter blocks for a busy day.',
      steps: [warmup(8), intervals(4, 8, 92, 2, 55), cooldown(5)] },
    { id: 'sweet-spot-3x10', name: 'Sweet spot 3 × 10', description: 'A first step into sweet spot training.',
      steps: [warmup(10), intervals(3, 10, 88, 4, 55), cooldown(6)] },
    { id: 'sweet-spot-3x12', name: 'Sweet spot 3 × 12', description: 'Just under threshold: a lot of training for the tiredness it costs.',
      steps: [warmup(10), intervals(3, 12, 90, 4, 55), cooldown(6)] },
    { id: 'sweet-spot-3x15', name: 'Sweet spot 3 × 15', description: 'More time just under threshold.',
      steps: [warmup(10), intervals(3, 15, 90, 5, 55), cooldown(6)] },
    { id: 'sweet-spot-2x20', name: 'Sweet spot 2 × 20', description: 'Two long blocks just under threshold.',
      steps: [warmup(10), intervals(2, 20, 90, 6, 55), cooldown(8)] },
    { id: 'sweet-spot-surges', name: 'Sweet spot with surges',
      description: 'Hold sweet spot and surge for fifteen seconds every three minutes.',
      steps: [warmup(10), intervals(4, 2.75, 88, 0.25, 130), steady(5, 50), intervals(4, 2.75, 88, 0.25, 130), steady(5, 50),
      intervals(4, 2.75, 88, 0.25, 130), cooldown(8)] },
  ] },
  { name: 'Threshold', workouts: [
    { id: 'threshold-3x10', name: 'Threshold 3 × 10', description: 'Efforts close to your FTP, short enough to hold steady.',
      steps: [warmup(12), intervals(3, 10, 98, 5, 50), cooldown(8)] },
    { id: 'threshold-4x8', name: 'Threshold 4 × 8', description: 'Right at your FTP, in pieces you can finish.',
      steps: [warmup(12), intervals(4, 8, 100, 4, 50), cooldown(8)] },
    { id: 'threshold-5x5', name: 'Threshold 5 × 5', description: 'Slightly over your FTP with short rests.',
      steps: [warmup(12), intervals(5, 5, 103, 3, 50), cooldown(8)] },
    { id: 'threshold-2x20', name: 'Threshold 2 × 20', description: 'Two long efforts close to your FTP.',
      steps: [warmup(12), intervals(2, 20, 97, 6, 50), cooldown(8)] },
    { id: 'threshold-3x15', name: 'Threshold 3 × 15', description: 'A big threshold session for when you are fresh.',
      steps: [warmup(12), intervals(3, 15, 96, 6, 50), cooldown(8)] },
    {
      id: 'over-unders', name: 'Over-unders 3 × 9', description: 'Swing just over and just under your FTP without a rest.',
      steps: [warmup(10), intervals(3, 2, 92, 1, 106), steady(4, 50), intervals(3, 2, 92, 1, 106), steady(4, 50),
        intervals(3, 2, 92, 1, 106), cooldown(8)],
    },
    { id: 'climb-repeats', name: 'Climbing repeats', description: 'Six-minute climbs that end with a hard minute.',
      steps: [warmup(12), steady(5, 95), steady(1, 115), steady(4, 50), steady(5, 95), steady(1, 115), steady(4, 50), steady(5, 95),
      steady(1, 115), steady(4, 50), steady(5, 95), steady(1, 115), cooldown(8)] },
  ] },
  { name: 'VO2 max', workouts: [
    { id: 'vo2-8x1', name: 'VO2 max 8 × 1', description: 'One-minute efforts. A compact hard ride.',
      steps: [warmup(12), intervals(8, 1, 125, 1.5, 50), cooldown(8)] },
    { id: 'vo2-6x2', name: 'VO2 max 6 × 2', description: 'Shorter and harder than the three-minute version.',
      steps: [warmup(12), intervals(6, 2, 120, 2, 50), cooldown(8)] },
    { id: 'vo2-5x3', name: 'VO2 max 5 × 3', description: 'Three-minute efforts well above your FTP.',
      steps: [warmup(12), intervals(5, 3, 115, 3, 50), cooldown(8)] },
    { id: 'vo2-4x4', name: 'VO2 max 4 × 4', description: 'Long, hard efforts with equal rest.',
      steps: [warmup(12), intervals(4, 4, 110, 4, 50), cooldown(8)] },
    {
      id: 'thirty-thirties', name: '30/30s', description: 'Two sets of ten short, sharp efforts with equal rest.',
      steps: [warmup(12), intervals(10, 0.5, 125, 0.5, 50), steady(5, 50), intervals(10, 0.5, 125, 0.5, 50), cooldown(8)],
    },
    { id: 'forty-twenties', name: '40/20s', description: 'Forty seconds hard, twenty easy, in three sets of eight.',
      steps: [warmup(12), intervals(8, 40 / 60, 120, 20 / 60, 50), steady(5, 50), intervals(8, 40 / 60, 120, 20 / 60, 50), steady(5, 50),
      intervals(8, 40 / 60, 120, 20 / 60, 50), cooldown(8)] },
  ] },
  { name: 'Sprints and short power', workouts: [
    { id: 'sprints-8x15s', name: 'Sprints 8 × 15 s', description: 'Short sprints with full rest. Stay smooth as the load comes on.',
      steps: [warmup(12), intervals(8, 0.25, 200, 3.75, 50), cooldown(8)] },
    { id: 'minute-power-6x1', name: 'Minute power 6 × 1', description: 'One minute very hard, four minutes easy.',
      steps: [warmup(12), intervals(6, 1, 145, 4, 50), cooldown(8)] },
    { id: 'twenty-tens', name: '20/10s', description: 'Two sets of eight short, very hard efforts with ten-second rests.',
      steps: [warmup(12), intervals(8, 20 / 60, 160, 10 / 60, 40), steady(8, 50), intervals(8, 20 / 60, 160, 10 / 60, 40), cooldown(10)] },
  ] },
];

export const LIBRARY: Workout[] = LIBRARY_GROUPS.flatMap((g) => g.workouts);

export const groupOf = (id: string): string | undefined => LIBRARY_GROUPS.find((g) => g.workouts.some((w) => w.id === id))?.name;
