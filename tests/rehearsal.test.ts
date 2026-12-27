import { describe, expect, it } from 'vitest';
import { Course } from '../src/shared/course';
import { PacingPlan } from '../src/shared/pacing';
import { CDA, CRR, stepSpeed } from '../src/shared/physics';
import { CALM, cleanConditions, heatLoss, windOn, type Conditions } from '../src/shared/raceDay';
import { cleanFuel, DEFAULT_FUEL, FuelReminders, reminderText, reviewPacing } from '../src/shared/rehearsal';
import { RideSession } from '../src/shared/session';
import { bundled, straight } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR };
const flat = straight(20000, () => 100); // heads north
const plan = (conditions: Partial<Conditions> = {}, course: Course = flat) =>
  new PacingPlan({ course, start: 0, finish: course.lapLength, body, ftp: 220, effort: 75, conditions: { ...CALM, ...conditions } });

describe('race-day weather', () => {
  it('knows where the wind comes from', () => {
    const north = Math.PI / 2;
    const { head, cross } = windOn({ ...CALM, wind: 10, from: 0 }, north);
    expect(head).toBeCloseTo(5); // half of the forecast at a rider's height
    expect(cross).toBeCloseTo(0);
    expect(windOn({ ...CALM, wind: 10, from: 180 }, north).head).toBeCloseTo(-5);
    expect(windOn({ ...CALM, wind: 10, from: 90 }, 0).head).toBeCloseTo(5);
    expect(Math.abs(windOn({ ...CALM, wind: 10, from: 90 }, north).cross)).toBeCloseTo(5);
  });

  it('slows a rider as much as the air rushing past says', () => {
    const settle = (power: number, head: number) => {
      let speed = 8;
      for (let i = 0; i < 600; i++) speed = stepSpeed(body, { speed, power, grade: 0, elevation: 0, maxSpeed: 40, draft: 1, wind: { head, cross: 0 } }, 0.5);
      return speed;
    };
    const v = settle(200, 3);
    const watts = (0.5 * CDA * 1.225 * (v + 3) ** 2 + 84 * 9.80665 * CRR) * v;
    expect(watts).toBeCloseTo(200, 0);
    expect(settle(200, -3)).toBeGreaterThan(settle(200, 0));
  });

  it('moves the race-day time, and leaves the ride in still air', () => {
    const calm = plan();
    expect(calm.raceSeconds).toBe(calm.seconds);
    const into = plan({ wind: 6, from: 0 });
    const behind = plan({ wind: 6, from: 180 });
    const side = plan({ wind: 6, from: 90 });
    expect(into.raceSeconds).toBeGreaterThan(calm.seconds + 120);
    expect(behind.raceSeconds).toBeLessThan(calm.seconds - 120);
    expect(side.raceSeconds).toBeGreaterThan(calm.seconds);
    expect(into.seconds).toBeCloseTo(calm.seconds, -1);
    expect(into.timeAt(flat.lapLength)).toBeCloseTo(into.seconds, 5);
  });

  it('costs time on a course that ends where it began, wherever the wind is from', () => {
    const lake = new Course(bundled('ironman-lake-placid'));
    const calm = plan({}, lake);
    for (const from of [0, 90, 180, 270]) expect(plan({ wind: 5.5, from }, lake).raceSeconds).toBeGreaterThan(calm.seconds + 120);
  });

  it('asks for less in the heat, unless you are used to it', () => {
    const cool = plan();
    const hot = plan({ temp: 32 });
    const used = plan({ temp: 32, usedToHeat: true });
    expect(hot.normal / cool.normal).toBeCloseTo(0.938, 1.5);
    expect(hot.raceSeconds).toBeGreaterThan(cool.seconds);
    expect(used.average).toBeGreaterThan(hot.average);
    expect(heatLoss({ temp: 10, usedToHeat: false })).toBe(0);
  });

  it('survives settings that make no sense', () => {
    expect(cleanConditions({ wind: 99, from: NaN, temp: 80, usedToHeat: 1 as never })).toEqual({ wind: 15, from: 270, temp: 38, usedToHeat: false });
    expect(cleanConditions(undefined)).toEqual(CALM);
    expect(cleanFuel({ carbs: -5, fluid: 'x' as never })).toEqual({ carbs: 0, fluid: 600 });
    expect(cleanFuel(null)).toEqual(DEFAULT_FUEL);
  });
});

describe('eat and drink reminders', () => {
  it('come every 20 and 15 minutes, together on the hour', () => {
    const r = new FuelReminders({ carbs: 60, fluid: 600 });
    const all: [number, string][] = [];
    for (let t = 0; t <= 3600; t += 0.5) { const due = r.due(t); if (due) all.push([t / 60, reminderText(due)]); }
    expect(all.map(([m]) => m)).toEqual([15, 20, 30, 40, 45, 60]);
    expect(all[0][1]).toBe('Drink 150 millilitres');
    expect(all[1][1]).toBe('Eat 20 grams of carbs');
    expect(all[5][1]).toBe('Eat 20 grams of carbs and drink 150 millilitres');
    expect(r.next(3600 + 300)).toEqual({ carbs: 900, fluid: 600 });
  });

  it('leave out what is switched off, and do not repeat after a ride carries on', () => {
    const r = new FuelReminders({ carbs: 0, fluid: 600 }, 1000);
    expect(r.due(1201)).toBeNull();
    expect(r.next(1201).carbs).toBeNull();
    expect(r.due(1800)).toEqual({ carbs: 0, fluid: 150 });
  });
});

describe('review of a paced ride', () => {
  const hilly = straight(11000, (d) => 200 + 40 * Math.sin(d / 800));
  const p = plan({}, hilly);
  const ride = (power: (d: number) => number, until = Infinity) => {
    const s = new RideSession({
      course: hilly, body, laps: 1, botCount: 0, ftp: 220, ghost: null,
      header: { id: 'r', courseId: 'x', courseName: 'X', startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false, laps: 1, pacing: p.record(null) },
    });
    while (!s.crossed && s.distance < until) s.tick(0.1, { power: power(s.distance), cadence: 88, hr: 140 });
    return s.toRide();
  };

  it('finds a ride on target when it kept to the plan', () => {
    const r = reviewPacing(ride((d) => p.target(d)), 1000)!;
    expect(r.on).toBeGreaterThan(0.98);
    expect(r.normalRidden).toBeCloseTo(r.normalAsked, 0);
    expect(r.parts).toHaveLength(11);
    expect(r.parts[3].from).toBe(3000);
    expect(r.parts.at(-1)!.to).toBeCloseTo(hilly.lapLength, 0);
  });

  it('finds where it was too hard and too easy', () => {
    const r = reviewPacing(ride((d) => p.target(d) + (d > 3000 && d < 4000 ? 60 : d > 8000 ? -40 : 0)), 1000)!;
    const off = r.parts.map((x) => Math.round(x.ridden - x.asked));
    expect(off[3]).toBeGreaterThan(55);
    expect(off[6]).toBe(0);
    expect(off[9]).toBeLessThan(-30);
    expect(r.over).toBeGreaterThan(0.04);
    expect(r.under).toBeGreaterThan(r.over);
    expect(r.on + r.over + r.under).toBeCloseTo(1);
  });

  it('covers only what was ridden, and nothing on older rides', () => {
    const early = ride((d) => p.target(d), 5000);
    expect(reviewPacing(early, 1000)!.parts).toHaveLength(5);
    expect(reviewPacing({ ...early, pacing: { effort: 75, seconds: 100 } }, 1000)).toBeNull();
  });
});
