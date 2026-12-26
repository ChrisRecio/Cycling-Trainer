import { describe, expect, it } from 'vitest';
import { mix, type Heard } from '../src/shared/sounds';

const riding = (h: Partial<Heard> = {}) => mix({ speed: 9, cadence: 90, power: 200, drafting: false, other: null, ...h });

describe('ride sounds', () => {
  it('is quiet at a standstill', () => {
    const l = riding({ speed: 0, cadence: 0, power: 0 });
    for (const k of ['wind', 'tyres', 'chain', 'freewheel', 'other'] as const) expect(l[k]).toBe(0);
  });

  it('has the chain or the freewheel, never both', () => {
    expect(riding()).toMatchObject({ freewheel: 0 });
    expect(riding().chain).toBeGreaterThan(0);
    expect(riding({ cadence: 0, power: 0 })).toMatchObject({ chain: 0 });
    expect(riding({ cadence: 0, power: 0 }).freewheel).toBeGreaterThan(0);
  });

  it('gets louder and brighter with speed, and calmer behind a rider', () => {
    expect(riding({ speed: 15 }).wind).toBeGreaterThan(riding().wind * 2);
    expect(riding({ speed: 15 }).windTone).toBeGreaterThan(riding().windTone);
    expect(riding({ drafting: true }).wind).toBeLessThan(riding().wind);
  });

  it('hears a rider pass on the side they are on', () => {
    const at = (ahead: number) => riding({ other: { ahead, right: -1.4, speed: 11, coasting: true } });
    expect(at(0).other).toBeGreaterThan(at(8).other);
    expect(at(40).other).toBe(0);
    expect(at(0).otherPan).toBeLessThan(-0.5);
    expect(at(0).otherClicks).toBeGreaterThan(100);
  });
});
