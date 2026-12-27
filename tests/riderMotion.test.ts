import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readPack } from '../src/renderer/world/assets';
import { CRANK_R } from '../src/renderer/world/bike';
import { RiderMotion, type Riding, type Skeleton } from '../src/renderer/world/riderMotion';

const body = (key: 'm' | 'f') => {
  const file = fs.readFileSync(`src/renderer/public/world/rider-${key}.pack`);
  return readPack<Skeleton>(file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer, key);
};
const DT = 1 / 60;
const flat: Riding = { speed: 10, cadence: 88, power: 220, grade: 0 };
const climb: Riding = { speed: 3.5, cadence: 66, power: 320, grade: 0.09 };
const sprint: Riding = { speed: 14, cadence: 105, power: 900, grade: 0 };
const down: Riding = { speed: 15, cadence: 0, power: 0, grade: -0.06 };
const aero: Riding = { ...flat, tuck: true };
const PARTS = ['pelvis', 'chest', 'head', 'uarmL', 'farmL', 'handL', 'uarmR', 'farmR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'] as const;

const ride = (m: RiderMotion, seconds: number, r: Riding, turning = 0, each?: () => void) => {
  for (let i = 0; i < seconds * 60; i++) { m.update(DT, r, turning); each?.(); }
};

describe.each(['m', 'f'] as const)('a moving rider (%s)', (key) => {
  const { meta, arrays } = body(key);
  const rest = (p: string) => (meta.joints as Record<string, { at: number[] }>)[p].at;
  const long = (a: string, b: string) => Math.hypot(...rest(a).map((v, i) => v - rest(b)[i]));

  it('keeps hold of the bars and pedals, with limbs of one length, whatever happens', () => {
    for (const seed of [undefined, 0, 1, 2, 3, 4, 5]) {
      const m = new RiderMotion(meta, 0.6, true, seed);
      const limbs = (['L', 'R'] as const).flatMap((s) => [
        [`uarm${s}`, `farm${s}`, long(`uarm${s}`, `farm${s}`)], [`farm${s}`, `hand${s}`, long(`farm${s}`, `hand${s}`)],
        [`thigh${s}`, `shin${s}`, meta.l1], [`shin${s}`, `foot${s}`, meta.l2],
      ] as const);
      let before = PARTS.map((p) => m.joint(p).clone());
      let worst = { limb: 0, pedal: 0, jump: 0 };
      const check = () => {
        for (const [from, to, length] of limbs) worst.limb = Math.max(worst.limb, Math.abs(m.joint(from).distanceTo(m.joint(to)) - length));
        for (const { px, py } of [m.feet.L, m.feet.R]) worst.pedal = Math.max(worst.pedal, Math.abs(Math.hypot(px, py - 0.275) - CRANK_R));
        const now = PARTS.map((p) => m.joint(p).clone());
        worst.jump = Math.max(worst.jump, ...now.map((p, i) => p.distanceTo(before[i])));
        before = now;
      };
      const legs = [
        [flat, 0], [climb, 0], [aero, 0.1], [climb, 0], [sprint, 0], [down, 0.4], [down, -0.4], [aero, 0], [flat, 0],
      ] as const;
      for (const [r, turning] of legs) {
        worst = { limb: 0, pedal: 0, jump: 0 };
        ride(m, 14, r, turning, check);
        expect(worst.limb).toBeLessThan(5e-5);
        expect(worst.pedal).toBeLessThan(1e-6);
        expect(worst.jump).toBeLessThan(0.07); // metres in a frame, even as a bike rocks in a sprint
      }
    }
  });

  it('has skin that hangs wholly on its bones', () => {
    const { weight, skin } = arrays;
    for (let i = 0; i < weight.length; i += 4) expect(weight[i] + weight[i + 1] + weight[i + 2] + weight[i + 3]).toBe(255);
    expect(Math.max(...Array.from(skin))).toBeLessThan(new RiderMotion(meta, 0, false).bones.length);
  });
});

describe('how riders sit', () => {
  const { meta } = body('m');

  it('coasts with the pedals level, and stays still without time passing', () => {
    const m = new RiderMotion(meta, 0.6, false);
    ride(m, 5, flat);
    ride(m, 4, down);
    expect(Math.abs(Math.sin(m.pedal))).toBeLessThan(0.02);
    const at = m.pedal;
    ride(m, 3, down);
    expect(m.pedal).toBeCloseTo(at, 2);
    const head = m.joint('head').clone();
    m.update(0, flat);
    expect(m.joint('head').distanceTo(head)).toBeLessThan(1e-9);
  });

  it('gets out of the saddle for a while on steep climbs and in sprints, never on the flat', () => {
    const m = new RiderMotion(meta, 0, true, 3);
    let most = 0;
    let least = 1;
    ride(m, 60, flat, 0, () => { most = Math.max(most, m.standing); });
    expect(most).toBe(0);
    ride(m, 120, climb, 0, () => { most = Math.max(most, m.standing); if (most === 1) least = Math.min(least, m.standing); });
    expect([most, least]).toEqual([1, 0]);
    ride(m, 2, sprint);
    expect(m.standing).toBe(1);
    ride(m, 3, flat);
    expect(m.standing).toBe(0);
  });

  it('leans into bends', () => {
    const m = new RiderMotion(meta, 0, false);
    ride(m, 3, down, 0.3);
    expect(m.bank).toBeLessThan(-0.3); // left
    ride(m, 3, down, -0.3);
    expect(m.bank).toBeGreaterThan(0.3);
  });

  it('gives simulated riders a way of sitting of their own', () => {
    const heads = [0, 1, 2, 3].map((seed) => { const m = new RiderMotion(meta, 0, false, seed); return m.joint('head').x.toFixed(4); });
    expect(new Set(heads).size).toBe(4);
  });
});
