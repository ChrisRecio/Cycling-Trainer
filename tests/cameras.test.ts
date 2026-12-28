import { describe, expect, it } from 'vitest';
import { Cameras } from '../src/renderer/world/cameras';
import type { Placed } from '../src/renderer/world/shown';
import type { World } from '../src/renderer/world/world';
import { Playback } from '../src/shared/replay';
import { emptySamples, type Ride } from '../src/shared/rides';
import { straight } from './helpers';

const road = straight(8000, () => 50);
const samples = emptySamples();
for (let i = 1; i <= 600; i++) for (const [k, v] of Object.entries({ t: i, wall: i, d: i * 10, power: 200, hr: 140, cadence: 90, speed: 10 })) samples[k as 't'].push(v);
const ride = { startDistance: 0, laps: 1, samples, efforts: [] } as unknown as Ride;

/** Films so many seconds, 30 pictures in each, and gives the place of the camera in the world for each. */
function film(choice: Cameras['choice'], from: number, seconds: number, world: Partial<World> = {}, rate = 1) {
  const p = new Playback(ride, road);
  const cameras = new Cameras(p);
  cameras.choice = choice;
  cameras.rate = rate;
  const ground = { groundAt: () => 50, hidden: () => false, ...world } as unknown as World;
  return Array.from({ length: seconds * 30 }, (_, i) => {
    p.seek(from + (i * rate) / 30);
    const c = road.centre(p.distance);
    const me: Placed = { ...c, heading: Math.PI / 2, pitch: 0 };
    const shot = cameras.aim(me, ground);
    if (typeof shot === 'string') return { kind: shot, x: 0, y: 0, z: 0, away: 0 };
    return { kind: 'shot', x: me.x + shot.eye.x, y: me.y - shot.eye.z, z: me.z + shot.eye.y, away: shot.eye.length() };
  });
}

describe('filming a replay', () => {
  it('stands still beside the road while the rider passes, then moves on', () => {
    for (const rate of [0.5, 1, 4]) {
      const shots = film('roadside', 100, 40, {}, rate);
      const spots = new Set(shots.map((s) => `${s.x.toFixed(2)} ${s.y.toFixed(2)}`));
      expect(spots.size).toBeGreaterThan(3);
      expect(spots.size).toBeLessThan(rate > 1 ? 14 : 6);
      for (const s of shots) {
        expect(Math.abs(s.x - road.centre(1000).x)).toBeGreaterThan(5); // off the tarmac
        expect(s.z).toBeGreaterThan(51);
        expect(s.away).toBeLessThan(125);
      }
      expect(Math.min(...shots.map((s) => s.away))).toBeLessThan(10);
    }
  });

  it('looks for a side without trees in the way', () => {
    const x = road.centre(1000).x;
    const shots = film('roadside', 100, 30, { hidden: (from) => from.x > x });
    expect(shots.every((s) => s.x < x)).toBe(true);
  });

  it('floats smoothly overhead and does not leave the line of the road', () => {
    const shots = film('overhead', 100, 9);
    for (let i = 1; i < shots.length; i++) expect(Math.hypot(shots[i].x - shots[i - 1].x, shots[i].y - shots[i - 1].y)).toBeLessThan(1);
    for (const s of shots) { expect(s.z).toBeGreaterThan(68); expect(Math.abs(s.x - road.centre(1000).x)).toBeLessThan(10); }
  });

  it('cuts between views on its own, and leaves a chosen one alone', () => {
    const kinds = film('auto', 100, 60).map((s) => s.kind);
    expect(new Set(kinds)).toEqual(new Set(['shot', 'chase', 'side']));
    expect(new Set(film('chase', 100, 10).map((s) => s.kind))).toEqual(new Set(['chase']));
  });
});
