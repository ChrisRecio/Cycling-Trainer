import { describe, expect, it } from 'vitest';
import { Junctions, type Paving } from '../src/renderer/world/junctions';
import { planSigns } from '../src/renderer/world/roadside';
import { Roads, Trail } from '../src/shared/roads';
import { bundled } from './helpers';

describe.each(['lake-placid-roads', 'mont-tremblant-roads'])('%s', (area) => {
  const roads = new Roads(bundled(area));
  const junctions = new Junctions(roads);
  const pavings = Array.from({ length: junctions.count }, (_, j) => junctions.paving(j));

  /** Height of the tarmac at a place, or null beside it. */
  function heightAt({ x, y, position: p, surface }: Paving, px: number, py: number): number | null {
    const u = px - x;
    const v = py - y;
    for (let t = 0; t < surface.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => ({ x: p[surface[t + k] * 3], y: -p[surface[t + k] * 3 + 2], z: p[surface[t + k] * 3 + 1] }));
      const all = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
      const wb = ((u - a.x) * (c.y - a.y) - (c.x - a.x) * (v - a.y)) / all;
      const wc = ((b.x - a.x) * (v - a.y) - (u - a.x) * (b.y - a.y)) / all;
      if (wb >= -1e-6 && wc >= -1e-6 && wb + wc <= 1 + 1e-6) return a.z + wb * (b.z - a.z) + wc * (c.z - a.z);
    }
    return null;
  }

  /** Height of a road's own surface at a place, or null beside it or where a junction takes over. */
  function onRoad(edge: number, x: number, y: number): number | null {
    const [from, to] = junctions.open(edge);
    for (const [a, b] of [[from, Math.min(to, from + 60)], [Math.max(from, to - 60), to]]) {
      for (let d = a; d <= b; d += 0.25) {
        const c = roads.crossing(d);
        const dx = x - c.x;
        const dy = y - c.y;
        if (Math.abs(dy * c.nx - dx * c.ny) < 0.2 && Math.abs(dx * c.nx + dy * c.ny) <= 3.9) return c.z;
      }
    }
    return null;
  }

  describe('junctions', () => {
    it('are paved without folds, facing up', () => {
      pavings.forEach(({ position: p, surface }, j) => {
        for (let t = 0; t < surface.length; t += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => [p[surface[t + k] * 3], -p[surface[t + k] * 3 + 2]]);
          expect((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]), roads.file.network!.junctions[j]).toBeGreaterThan(-1e-6);
        }
      });
    });

    it('carry every way through on tarmac, at the height riders are drawn', () => {
      let worst = 0;
      roads.edges.forEach((e, edge) => {
        for (const dir of [1, -1] as const) {
          const j = dir > 0 ? e.to : e.from;
          for (const w of roads.ways(edge, dir)) {
            const t = Trail.from(roads, { edge, dir });
            t.take(0, w, 0);
            const mid = e.length;
            for (let d = mid - 40; d < mid + 40; d += 2) {
              for (const lane of [0, 1.6]) {
                const p = t.lane(d, lane);
                const z = heightAt(pavings[j], p.x, p.y) ?? onRoad(edge, p.x, p.y) ?? onRoad(w.edge, p.x, p.y);
                expect(z, `${e.id} to ${w.name} at ${d - mid}, lane ${lane}`).not.toBeNull();
                worst = Math.max(worst, Math.abs(z! - (junctions.heightAt(p.x, p.y) ?? p.z)));
              }
            }
          }
        }
      });
      expect(worst).toBeLessThan(0.08);
    });

    it('have the name of each road beside it, for both directions', () => {
      const signs = planSigns(roads);
      expect(signs.filter((s) => s.sign.kind === 'street').length).toBeGreaterThanOrEqual(roads.edges.length * 2);
      expect(signs.some((s) => s.sign.kind === 'distance')).toBe(false);
    });
  });
});
