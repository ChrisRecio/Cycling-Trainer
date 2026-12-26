import { describe, expect, it } from 'vitest';
import { emptySamples } from '../src/shared/rides';
import { rideStats, trainingHistory, trainingLoad, zoneOf, type HistoryRide } from '../src/shared/training';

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
