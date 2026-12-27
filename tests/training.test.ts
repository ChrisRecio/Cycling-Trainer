import { describe, expect, it } from 'vitest';
import { emptySamples } from '../src/shared/rides';
import { suggestRide, type SuggestRide } from '../src/shared/suggest';
import { bestCurve, CURVE_SECONDS, curveBefore, ftpShown, goalProgress, rideStats, trainingHistory, trainingLoad, zoneOf, type HistoryRide } from '../src/shared/training';

const samples = (watts: number[], every = 1) => {
  const s = emptySamples();
  watts.forEach((w, i) => { s.t.push((i + 1) * every); s.power.push(w); });
  return s;
};
const steady = (seconds: number, w: number) => Array<number>(seconds).fill(w);
const made = (startedAt: string, watts: number[], o: Partial<HistoryRide> = {}): HistoryRide => ({
  startedAt, seconds: watts.length, distance: 1000, ascent: 10, kilojoules: 100, demo: false, stats: rideStats(samples(watts)), ...o,
});

describe('training history', () => {
  it('finds best power and counts surges for more than the average', () => {
    const s = rideStats(samples([...steady(600, 150), ...steady(60, 400), ...steady(600, 150)]));
    expect(s.best).toEqual([400, 400, 200, 163, null]);
    expect(s.weightedPower).toBeGreaterThan(190); // the plain average is 162
    expect(rideStats(samples(steady(3600, 200))).weightedPower).toBe(200);
    expect(s.powerSeconds.reduce((a, b) => a + b, 0)).toBe(1260);
  });

  it('reads samples that are further apart as lasting longer', () => {
    expect(rideStats(samples(steady(100, 250), 3)).best).toEqual([250, 250, 250, null, null]);
  });

  it('scores an hour at FTP as 100 and sorts power into zones', () => {
    expect(trainingLoad(3600, 220, 220)).toBeCloseTo(100);
    expect([50, 111, 112, 152, 182, 212, 242].map((w) => zoneOf(w, 200))).toEqual([0, 0, 1, 2, 3, 4, 5]);
  });

  it('adds up weeks from Monday and leaves out try-outs', () => {
    const now = new Date(2026, 11, 26, 12); // a Saturday
    const at = (d: number, h = 9) => new Date(2026, 11, d, h).toISOString();
    const t = trainingHistory([
      made(at(20), steady(1800, 180)), made(at(21), steady(1200, 200)), made(at(26), steady(600, 210), { ftp: 300 }),
      made(at(25), steady(600, 900), { demo: true }),
    ], 200, now);
    expect(t.weeks).toHaveLength(12);
    expect(t.weeks.slice(-2).map((w) => [w.rides, w.seconds])).toEqual([[1, 1800], [2, 1800]]);
    expect(t.best[0].ever!.watts).toBe(210);
    expect(t.zoneSeconds).toEqual([0, 600, 0, 3000, 0, 0]);
    const today = t.trend.at(-1)!;
    expect(today.day.getDate()).toBe(26);
    expect(today.fatigue).toBeGreaterThan(today.fitness);
  });

  it('copes with no rides', () => {
    const t = trainingHistory([], 200);
    expect(t.best.every((b) => b.ever === null)).toBe(true);
    expect(t.trend.length).toBeGreaterThan(70);
  });
});

describe('power curve', () => {
  const at = (s: number) => CURVE_SECONDS.indexOf(s as (typeof CURVE_SECONDS)[number]);

  it('has the best average for every length the ride is long enough for', () => {
    const { curve } = rideStats(samples([...steady(300, 100), ...steady(60, 400), ...steady(300, 100)]));
    expect(curve).toHaveLength(at(600) + 1);
    expect([1, 60, 120, 600].map((s) => curve[at(s)])).toEqual([400, 400, 250, 130]);
  });

  it('compares with the six weeks before the ride only', () => {
    const now = '2026-12-26T12:00:00.000Z';
    const rides = [
      made('2026-12-20T12:00:00.000Z', steady(60, 200)), made('2026-12-01T12:00:00.000Z', [...steady(10, 300), ...steady(290, 150)]),
      made('2026-10-01T12:00:00.000Z', steady(600, 500)), made(now, steady(600, 500)), made('2026-12-21T12:00:00.000Z', steady(600, 500), { demo: true }),
    ];
    const before = curveBefore(rides, now);
    expect(before).toHaveLength(at(300) + 1);
    expect([10, 60, 300].map((s) => before[at(s)])).toEqual([300, 200, 155]);
    expect(bestCurve([])).toEqual([]);
  });
});

describe('FTP shown by a ride', () => {
  it('is 95% of the best 20 minutes, or the best hour if that is more', () => {
    expect(ftpShown(rideStats(samples(steady(1100, 300))))).toBeNull();
    expect(ftpShown(rideStats(samples([...steady(1200, 260), ...steady(900, 100)])))).toBe(247);
    expect(ftpShown(rideStats(samples(steady(3600, 240))))).toBe(240);
  });
});

describe('weekly goal', () => {
  const now = new Date(2026, 11, 26, 12); // a Saturday
  const at = (d: number) => new Date(2026, 11, d, 9).toISOString();
  const weeks = (...days: number[]) => trainingHistory(days.map((d) => made(at(d), steady(1800, 150), { distance: 15000 })), 200, now).weeks;

  it('measures this week in hours, kilometres or rides', () => {
    const w = weeks(21, 23);
    expect(goalProgress(w, { unit: 'hours', amount: 2 })).toEqual({ done: 1, met: false, streak: 0 });
    expect(goalProgress(w, { unit: 'km', amount: 30 })).toEqual({ done: 30, met: true, streak: 1 });
    expect(goalProgress(w, { unit: 'rides', amount: 0 })).toBeNull();
  });

  it('keeps a run of weeks alive until this week is over', () => {
    const goal = { unit: 'rides', amount: 1 } as const;
    expect(goalProgress(weeks(8, 15), goal)).toMatchObject({ met: false, streak: 2 });
    expect(goalProgress(weeks(8, 15, 22), goal)).toMatchObject({ met: true, streak: 3 });
    expect(goalProgress(weeks(1, 15, 22), goal)).toMatchObject({ streak: 2 });
  });
});

describe('ride suggested for today', () => {
  const now = new Date(2026, 11, 26, 12);
  const on = (daysAgo: number, minutes: number, watts: number, o: Partial<SuggestRide> = {}): SuggestRide =>
    made(new Date(2026, 11, 26 - daysAgo, 9).toISOString(), steady(minutes * 60, watts), o);
  /** Three easy rides a week for six weeks. */
  const base = Array.from({ length: 18 }, (_, i) => on(3 + Math.floor((i * 7) / 3), 60, 130));
  const tested = on(10, 30, 130, { workout: { id: 'ftp-ramp', name: '', completed: true, ftpBefore: 200, ftpAfter: 200 } });
  const pick = (rides: SuggestRide[], plan: string | null = null) => suggestRide(rides, 200, plan ? { workoutId: plan, plan: 'P' } : null, now).workoutId;

  it('asks for rest after a ride today or a much harder week', () => {
    expect(pick([...base, on(0, 45, 150)], 'vo2-5x3')).toBeNull();
    expect(pick([...base, on(1, 120, 180), on(2, 120, 180), on(3, 120, 180)], 'vo2-5x3')).toBe('recovery-30');
    expect(pick([on(0, 45, 150, { demo: true })])).toBe('endurance-45');
  });

  it('follows the plan, but leaves a day between hard rides', () => {
    expect(pick(base, 'vo2-5x3')).toBe('vo2-5x3');
    const hard = on(1, 45, 180);
    expect(pick([...base, hard], 'vo2-5x3')).toBe('endurance-45');
    expect(pick([...base, hard, on(2, 45, 180)], 'vo2-5x3')).toBe('recovery-30');
    expect(pick([...base, hard], 'endurance-60')).toBe('endurance-60');
    expect(pick([...base, hard])).toBe('endurance-45');
  });

  it('keeps to the days of the plan', () => {
    const plan = (day: string, rides = base) => suggestRide(rides, 200, { workoutId: 'vo2-5x3', plan: 'P', day }, now);
    expect(plan('2026-12-26')).toEqual({ workoutId: 'vo2-5x3', reason: 'Next in your plan, P.' });
    expect(plan('2026-12-24').reason).toBe('Next in your plan, P. It was planned for Thursday.');
    expect(plan('2026-12-27')).toEqual({ workoutId: null, reason: 'No ride is planned for today. Next in your plan is VO2 max 5 × 3 tomorrow.' });
    expect(plan('2026-12-29').reason).toMatch(/on Tuesday\.$/);
    expect(plan('2026-12-26', [...base, on(1, 45, 180)])).toMatchObject({ workoutId: 'endurance-45', putOff: true });
  });

  it('picks a test when it is due, easy time after two hard rides, and otherwise the hard ride done longest ago', () => {
    expect(pick(base)).toBe('ftp-ramp');
    expect(pick([...base, tested, on(2, 45, 180), on(4, 45, 180)])).toBe('endurance-60');
    expect(pick([...base, tested])).toBe('sweet-spot-3x12');
    const done = (id: string, daysAgo: number) => on(daysAgo, 60, 130, { workout: { id, name: '', completed: true, ftpBefore: 200 } });
    expect(pick([...base, tested, done('sweet-spot-3x12', 9), done('vo2-5x3', 12), done('threshold-3x10', 20), done('over-unders', 15)])).toBe('threshold-3x10');
  });
});
