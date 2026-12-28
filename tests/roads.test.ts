import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/store';
import { CDA, CRR } from '../src/shared/physics';
import type { Ride, RideHeader } from '../src/shared/rides';
import { asRidden, Roads, Trail } from '../src/shared/roads';
import { findSegments } from '../src/shared/segments';
import { RideSession, type SessionOptions } from '../src/shared/session';
import { bundled } from './helpers';

const placid = new Roads(bundled('lake-placid-roads'));
const edge = (id: string) => placid.edges.findIndex((e) => e.id === id);
const header: RideHeader = { id: 'ride-1', courseId: placid.file.id, courseName: placid.file.name, startedAt: '2026-12-27T15:00:00.000Z', startDistance: 0, demo: false };
const session = (course: Trail, o: Partial<SessionOptions> = {}) => new RideSession({
  course, header, body: { riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR }, laps: 1, botCount: 0, ftp: 200, ghost: null, seed: 7, ...o,
});
const ride = (s: RideSession, until: () => boolean, power = 220) => {
  for (let i = 0; i < 60000 && !until(); i++) s.tick(0.1, { power, cadence: 85, hr: 140 });
};
const from = (id: string, dir: 1 | -1 = 1) => Trail.from(placid, { edge: edge(id), dir });
/** Metres between a place on a trail and the nearest road of the network. */
const offRoad = (x: number, y: number) => {
  let best = Infinity;
  for (let i = 0; i < placid.n - 1; i++) {
    if (placid.gapAt(i)) continue;
    const dx = placid.x[i + 1] - placid.x[i];
    const dy = placid.y[i + 1] - placid.y[i];
    const f = Math.min(1, Math.max(0, ((x - placid.x[i]) * dx + (y - placid.y[i]) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - placid.x[i] - f * dx, y - placid.y[i] - f * dy));
  }
  return best;
};

describe.each(['lake-placid-roads', 'mont-tremblant-roads'])('the road network of %s', (area) => {
  const roads = new Roads(bundled(area));

  it('meets at the same place and height at every junction, and all of it can be reached', () => {
    const { junctions, edges } = roads.file.network!;
    expect(new Set(edges.map((e) => e.id)).size).toBe(edges.length);
    const seen = new Set([0]);
    for (const j of seen) {
      const at = roads.junction(j);
      for (const a of roads.arms(j)) {
        const e = roads.edges[a.edge];
        const i = a.dir > 0 ? e.first : e.last;
        expect(Math.hypot(roads.x[i] - at.x, roads.y[i] - at.y)).toBeLessThan(0.01);
        expect(roads.z[i]).toBeCloseTo(at.z, 1);
        seen.add(a.dir > 0 ? e.to : e.from);
      }
    }
    expect(seen.size).toBe(junctions.length);
  });

  it('has slopes that can be ridden, also over the junctions', () => {
    roads.edges.forEach((_, k) => {
      for (const dir of [1, -1] as const) {
        const t = Trail.from(roads, { edge: k, dir });
        t.grow(0);
        for (let i = 0; i < t.n; i++) expect(Math.abs(t.grade[i]), `${roads.edges[k].id} at ${i * 15} m`).toBeLessThan(0.18);
      }
    });
  });
});

describe('a ride over connected roads', () => {
  it('goes straight on when nothing is chosen, and never runs out of road', () => {
    const s = session(from('main-street'));
    let last = -1;
    for (let d = 0; d < 60000; d += 400) {
      s.trail!.grow(d);
      const next = s.trail!.ahead(d)!;
      expect(next.d).toBeGreaterThan(d);
      if (next.d !== last) {
        const angles = next.ways.map((w) => Math.abs(w.angle));
        expect(angles[next.picked]).toBe(Math.min(...angles));
      }
      last = next.d;
      const p = s.trail!.centre(d);
      expect(offRoad(p.x, p.y), `at ${d} m`).toBeLessThan(3);
    }
  });

  it('says which place each way leads to, and never the one you are leaving', () => {
    const tremblant = new Roads(bundled('mont-tremblant-roads'));
    const at = tremblant.edges.findIndex((e) => e.id === 'station');
    const [left, right] = tremblant.ways(at, 1);
    expect([left.name, left.towards]).toEqual(['Chemin du Village', 'Mont-Tremblant']);
    expect([right.name, right.towards]).toEqual(['Chemin du Village', 'Saint-Jovite']);
    expect(placid.way(edge('main-street'), 1).towards).not.toBe('Lake Placid');
  });

  it('takes the way you choose, until it is too late to brake', () => {
    const s = session(from('main-street'));
    const { ways, picked } = s.junction!;
    expect(ways.length).toBeGreaterThan(1);
    expect(ways.map((w) => w.angle)).toEqual(ways.map((w) => w.angle).sort((a, b) => b - a)); // left to right
    const other = (picked + 1) % ways.length;
    expect(s.choose(other)).toBe(true);
    expect(s.choose(other)).toBe(false);
    expect(s.junction!.picked).toBe(other);
    ride(s, () => s.junction!.final);
    expect(s.choose(picked)).toBe(false);
    const { distance } = s;
    const left = s.junction!.distance;
    ride(s, () => s.distance > distance + left + 60);
    expect(s.course.roadName(s.distance)).toBe(ways[other].name);
    expect(s.trail!.route(s.distance).at(-1)![0]).toBe(placid.edges[ways[other].edge].id);
  });

  it('turns back where you are, and the road is the same going home', () => {
    const s = session(from('loj-road'));
    ride(s, () => s.distance > 1500);
    const up = s.distance;
    const there = s.course.elevation(up - 500);
    expect(s.turnAround()).toBe(true);
    ride(s, () => s.distance > up + 600);
    expect(s.distance).toBeGreaterThan(up); // the count goes on
    const route = s.trail!.route(s.distance);
    expect(route.map((r) => r[0])).toEqual(['loj-road', 'loj-road']);
    const turn = Math.abs(route[0][2] - route[0][1]);
    expect(s.course.elevation(2 * turn - (up - 500))).toBeCloseTo(there, 0);
  });

  it('comes back from the end of a road that goes nowhere', () => {
    const dead = placid.edges.findIndex((e) => placid.arms(e.to).length === 1);
    const t = Trail.from(placid, { edge: dead, dir: 1 });
    t.grow(0);
    const [there, back] = t.route();
    expect([there[0], there[1] < there[2]]).toEqual([placid.edges[dead].id, true]);
    expect([back[0], back[1] > back[2]]).toEqual([placid.edges[dead].id, true]);
  });

  it('counts a climb the same however you got to it', () => {
    const k = edge('whiteface');
    const [climb] = placid.segmentsOn(k, 1).filter((s) => s.kind === 'climb');
    const direct = findSegments(Trail.from(placid, { edge: k, dir: 1 })).find((s) => s.id === climb.id)!;
    const { from: foot } = placid.edges[k];
    const before = placid.arms(foot).find((a) => a.edge !== k)!;
    const t = Trail.from(placid, { edge: before.edge, dir: -before.dir as 1 | -1 });
    t.grow(0);
    const { leg, ways } = t.ahead(0)!;
    t.take(leg, ways.find((w) => w.edge === k)!, 0);
    const later = findSegments(t).find((s) => s.id === climb.id)!;
    expect(later.end - later.start).toBeCloseTo(direct.end - direct.start, 6);
    expect(t.elevation(later.end) - t.elevation(later.start)).toBeCloseTo(climb.gain, -1);
  });

  it('leaves riders who went the other way on their own road', () => {
    const s = session(from('main-street'), { botCount: 14 });
    ride(s, () => s.junction!.distance < 200);
    const passed = s.distance + s.junction!.distance;
    const [ahead, behind] = s.bots.bots;
    ahead.d = passed + 60;
    behind.d = s.distance - 50;
    const old = s.trail!.centre(ahead.d);
    s.choose((s.junction!.picked + 1) % s.junction!.ways.length);
    expect(behind.on).toBeUndefined();
    const now = ahead.on!.centre(ahead.d);
    expect(Math.hypot(now.x - old.x, now.y - old.y)).toBeLessThan(1);
  });

  it('is saved with its route, and carries on from there after a crash', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-roads-'));
    const store = new Store(dir, fileURLToPath(new URL('../courses/', import.meta.url)), path.join(dir, 'fit'));
    const s = session(from('main-street'));
    s.choose((s.junction!.picked + 1) % s.junction!.ways.length);
    ride(s, () => s.distance > 4000);
    const saved = s.toRide();
    expect(saved.finished).toBe(false);
    store.beginRide(header);
    store.logRide(s.samples, s.timer.efforts, null, s.trail!.route(s.distance));
    const again: Ride = store.recover()!.ride;
    expect(again.route).toEqual(saved.route);
    expect(again.ascent).toBeCloseTo(saved.ascent, 0);
    expect(store.fitPath(again.id)).toMatch(/\.fit$/);

    const t = asRidden(placid, again) as Trail;
    for (const d of [100, 1500, 3900]) {
      const [a, b] = [t.centre(d), s.course.centre(d)];
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1);
    }
    const on = session(new Trail(placid, again.route!), { header: { ...header, route: again.route }, resume: { ride: again, away: 10 } });
    expect(on.distance).toBeCloseTo(saved.distance, 0);
    expect(on.junction).not.toBeNull();
    fs.rmSync(dir, { recursive: true });
  });

  it('refuses a route over a road it does not know', () => {
    expect(() => new Trail(placid, [['nowhere', 0, 100]])).toThrow('no road called nowhere');
  });
});
