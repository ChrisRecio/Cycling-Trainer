import { describe, expect, it } from 'vitest';
import { canReplay, moments, Playback, RaceTracks, timeAt } from '../src/shared/replay';
import { ridden, type Ride } from '../src/shared/rides';
import { asRidden, openCourse, Roads, Trail } from '../src/shared/roads';
import { RideSession } from '../src/shared/session';
import type { Course } from '../src/shared/course';
import type { RaceSetup } from '../src/shared/race';
import { bundled, straight } from './helpers';

const body = { riderKg: 75, bikeKg: 9, cda: 0.32, crr: 0.005 };

function ride(course: Course, seconds: number, extra: { race?: RaceSetup; act?: (s: RideSession, t: number) => void } = {}): { ride: Ride; places: Map<number, [number, number[]]> } {
  const session = new RideSession({
    course, laps: 1, botCount: 0, ftp: 220, body, ghost: null, race: extra.race ?? null,
    header: { id: 'r', courseId: course.file.id, courseName: '', startedAt: '2026-12-27T10:00:00Z', startDistance: 0, demo: false, laps: 1, ftp: 220, scene: { weather: 'rain', season: 'winter', body, drafting: false } },
  });
  const places = new Map<number, [number, number[]]>();
  for (let i = 1; i <= seconds * 10 && !session.finished; i++) {
    session.tick(0.1, { power: 180 + 80 * Math.sin(i / 200), cadence: 85, hr: 140 });
    extra.act?.(session, i / 10);
    places.set(i, [session.distance, session.bots.bots.map((b) => b.d)]);
  }
  return { ride: session.toRide(), places };
}

describe('playing a ride back', () => {
  const hill = straight(6000, (d) => 100 + 20 * Math.sin(d / 300));

  it('passes where the rider was between the saved seconds too', () => {
    const { ride: r, places } = ride(hill, 200);
    const p = new Playback(r, hill);
    expect(p.length).toBeGreaterThan(198);
    for (const [i, [d]] of places) {
      if (i / 10 > p.length) break;
      p.seek(i / 10);
      expect(Math.abs(p.distance - d)).toBeLessThan(0.25);
    }
    p.seek(1e9);
    expect(p.ended).toBe(true);
    expect(r.scene?.weather).toBe('rain');
  });

  it('never slides backwards on the way, and follows a turn', () => {
    const { ride: r } = ride(hill, 200, { act: (s, t) => { if (t === 100) expect(s.turnAround()).toBe(true); } });
    const p = new Playback(r, hill);
    let last = 0;
    const turned = Math.max(...r.samples.d);
    for (let t = 0; t <= 100; t += 0.05) { p.seek(t); expect(p.distance).toBeGreaterThanOrEqual(last - 1e-9); last = p.distance; }
    for (let t = 101; t <= 200; t += 0.05) { p.seek(t); expect(p.dir).toBe(-1); expect(p.distance).toBeLessThanOrEqual(turned); }
    const along = ridden(r.samples.d, 0);
    expect(timeAt(r, along, 0)).toBe(0);
    expect(timeAt(r, along, along[120])).toBeCloseTo(r.samples.t[120], 1);
  });

  it('lists the moments worth seeing in order', () => {
    const { ride: r } = ride(hill, 900);
    const list = moments(r, new Playback(r, hill).timer.segments, (v) => `${Math.round(v * 3.6)} km/h`);
    expect(list[0]).toEqual({ name: 'Start', time: 0 });
    expect(list.some((m) => /^Fastest, \d+ km\/h$/.test(m.name))).toBe(true);
    expect(list.some((m) => /^Hardest 10 seconds, 2[56]\d W$/.test(m.name))).toBe(true);
    expect(list.map((m) => m.time)).toEqual(list.map((m) => m.time).sort((a, b) => a - b));
    expect(canReplay(r)).toBe(true);
    expect(canReplay({ ...r, distance: 0 })).toBe(false);
  });

  it('brings back the riders of a race where they were', () => {
    const race: RaceSetup = { level: 'even', riders: 8, seed: 42 };
    const { ride: r, places } = ride(hill, 1500, { race });
    expect(r.race?.results?.length).toBe(9);
    const field = RaceTracks.of(r, hill, body, false)!;
    const p = new Playback(r, hill, field);
    for (const i of [300, 1500, 3005]) {
      p.seek(i / 10);
      places.get(i)![1].forEach((d, k) => expect(Math.abs(p.bots.bots[k].d - d)).toBeLessThan(1));
    }
  });

  it('leaves them out when the race would now go differently', () => {
    const { ride: r } = ride(hill, 1500, { race: { level: 'even', riders: 8, seed: 42 } });
    expect(RaceTracks.of(r, hill, { ...body, riderKg: 95 }, false)).toBeNull();
    const { results: _, ...unfinished } = r.race!;
    expect(RaceTracks.of({ ...r, race: unfinished, scene: undefined }, hill, body, false)).toBeNull();
    expect(RaceTracks.of({ ...r, race: unfinished }, hill, body, false)).not.toBeNull();
  });

  it('follows the way taken on connected roads', () => {
    const roads = openCourse(bundled('lake-placid-roads')) as Roads;
    const { junction } = roads.file.network!.starts[0];
    const { ride: r } = ride(Trail.from(roads, roads.arms(junction)[0]), 600);
    const p = new Playback(r, asRidden(roads, r));
    p.seek(p.length);
    expect(p.distance).toBeCloseTo(r.samples.d.at(-1)!, 1);
    expect(p.trail!.ahead(p.distance)).not.toBeNull();
  });
});
