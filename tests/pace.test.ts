import { describe, expect, it } from 'vitest';
import { FrameLog } from '../src/shared/frames';
import { Pace, STEPS } from '../src/renderer/world/pace';

/** Rides for some seconds on a card that needs `cost(step)` ms a frame. Null for a card that can't be timed. */
function ride(p: Pace, seconds: number, cost: (step: number) => number, timed = true): number[] {
  const seen: number[] = [];
  for (let t = 0; t < seconds;) {
    const ms = cost(p.step);
    const dt = Math.max(14, ms) / 1000;
    p.tick(dt, timed ? [ms] : []);
    t += dt;
    seen.push(p.step);
  }
  return seen;
}

describe('pace', () => {
  it('draws everything on a card with room', () => {
    const p = new Pace();
    ride(p, 60, () => 5);
    expect(p.step).toBe(0);
  });

  it('goes down until the card has power to spare, and stays there', () => {
    const p = new Pace();
    const cost = (s: number) => 16 * 0.8 ** s;
    ride(p, 60, cost);
    expect(cost(p.step)).toBeLessThan(11);
    const at = p.step;
    expect(new Set(ride(p, 600, cost))).toEqual(new Set([at]));
  });

  it('brings detail back once the road gets easier', () => {
    const p = new Pace();
    ride(p, 30, (s) => 16 * 0.8 ** s);
    ride(p, 300, () => 4);
    expect(p.step).toBe(0);
  });

  it('rarely tries again what was too much', () => {
    const p = new Pace();
    // One step is too dear and the next far cheaper, the worst case for hunting up and down.
    const seen = ride(p, 3600, (s) => (s ? 5 : 12));
    expect(seen.filter((s, i) => i && s !== seen[i - 1]).length).toBeLessThan(20);
  });

  it('is not fooled by a card that rests its clock', () => {
    const p = new Pace();
    // Short of work the card takes its time, and after two seconds of being busy it speeds up.
    ride(p, 3, () => 13);
    ride(p, 60, () => 8);
    expect(p.step).toBe(0);
    ride(p, 30, () => 30); // a hard stretch
    expect(p.step).toBeGreaterThan(0);
    ride(p, 900, () => 8);
    expect(p.step).toBe(0);
  });

  it('goes by the frame rate when the card cannot be timed', () => {
    const p = new Pace();
    ride(p, 60, (s) => 40 * 0.7 ** s, false);
    expect(40 * 0.7 ** p.step).toBeLessThan(20);
  });

  it('leaves the detail alone when the processor is what is slow', () => {
    const p = new Pace();
    for (let i = 0; i < 1000; i++) p.tick(0.04, [4]);
    expect(p.step).toBe(0);
  });

  it('asks for less with every step', () => {
    for (const [i, q] of STEPS.entries()) {
      if (!i) continue;
      const before = STEPS[i - 1];
      for (const k of ['sharpness', 'samples', 'shadow', 'grass'] as const) expect(q[k]).toBeLessThanOrEqual(before[k]);
    }
  });
});

describe('the record of a ride\'s picture', () => {
  const screen = { width: 2560, height: 1440, card: 'Test' };

  it('sums up the frames', () => {
    const log = new FrameLog();
    for (let i = 0; i < 1000; i++) { log.add(i % 50 ? 14 : 40, 1); log.addCard(7); }
    log.add(80, 1);
    log.add(5000, 1); // the window was hidden
    expect(log.record(screen)).toEqual({ fps: 68.6, low: 25, stutters: 1, seconds: 15, cardMs: 7, busy: 0.48, sharpness: 1, ...screen });
  });

  it('says nothing after a moment, or about a card it could not time', () => {
    const log = new FrameLog();
    for (let i = 0; i < 50; i++) log.add(14, 1);
    expect(log.record(screen)).toBeUndefined();
    for (let i = 0; i < 100; i++) log.add(14, 1);
    expect(log.record(screen)).not.toHaveProperty('busy');
  });
});
