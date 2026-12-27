import { describe, expect, it } from 'vitest';
import { driftHistory, heartDrift, type DriftReading } from '../src/shared/drift';
import { emptySamples, type Ride } from '../src/shared/rides';

type Second = { power: number; hr: number };
/** A ride of so many minutes. Heart rate flutters by a beat, as a real one does. */
function ride(minutes: number, at: (minute: number) => Partial<Second>, o: Partial<Ride> & { stop?: number } = {}) {
  const samples = emptySamples();
  for (let i = 0; i < minutes * 60; i++) {
    const { power = 180, hr = 140 } = at(i / 60);
    samples.t.push(i + 1);
    samples.wall.push(i + 1 + (i > minutes * 30 ? o.stop ?? 0 : 0));
    samples.power.push(power);
    samples.hr.push(hr && Math.round(hr + Math.sin(i / 7) * 1.4));
  }
  return heartDrift({ samples, ftp: 250, ...o });
}
const share = (r: DriftReading) => { if (!r.ok) throw new Error(r.why); return r.drift; };
const why = (r: DriftReading) => (r.ok ? `read ${r.drift}` : r.why);

describe('heart rate drift', () => {
  it('compares the halves after the warm-up', () => {
    // Ten minutes to warm up, then 140 for half an hour and 147 for another.
    const r = ride(70, (m) => ({ hr: m < 10 ? 100 : m < 40 ? 140 : 147 }));
    expect(share(r)).toBeCloseTo(0.05, 2);
    expect(r).toMatchObject({ seconds: 3600, halves: [{ power: 180, hr: 140 }, { power: 180, hr: 147 }] });
    expect(share(ride(70, () => ({})))).toBeCloseTo(0, 2);
  });

  it('counts a little less power at the same heart rate as drift too', () => {
    expect(share(ride(70, (m) => ({ power: m < 40 ? 200 : 192 })))).toBeCloseTo(200 / 192 - 1, 2);
  });

  it('leaves out easing off at the end, and all that follows the finish', () => {
    const r = ride(72, (m) => (m < 62 ? {} : { power: 90, hr: 115 }));
    expect(share(r)).toBeCloseTo(0, 2);
    expect(r.ok && r.seconds).toBeLessThan(3180);
    const cooled = ride(100, (m) => (m < 60 ? {} : { power: 90, hr: 115 }), { finish: { seconds: 3600, avgPower: 180, avgHr: 140 } });
    expect(share(cooled)).toBeCloseTo(0, 2);
    expect(cooled).toMatchObject({ seconds: 3000 });
  });

  it('does not take fading for a cool-down', () => {
    expect(why(ride(120, (m) => ({ power: m < 80 ? 200 : 140 })))).toBe('uneven');
  });

  it('says why a ride cannot tell', () => {
    expect(why(ride(70, () => ({ hr: 0 })))).toBe('noHeart');
    expect(why(ride(49, () => ({})))).toBe('short');
    expect(why(ride(70, (m) => ({ hr: m > 50 ? 0 : 140 })))).toBe('gaps');
    expect(why(ride(70, () => ({}), { stop: 900 }))).toBe('stopped');
    expect(why(ride(70, (m) => ({ power: m % 6 < 3 ? 260 : 100 })))).toBe('surges');
    expect(why(ride(70, (m) => ({ power: m < 40 ? 180 : 200 })))).toBe('uneven');
    expect(why(ride(70, () => ({ power: 235 })))).toBe('hard');
    expect(why(ride(70, () => ({ power: 0 })))).toBe('surges');
    expect(heartDrift({ samples: emptySamples() })).toEqual({ ok: false, why: 'noHeart' });
  });

  it('does not believe a monitor that repeats one number', () => {
    const samples = emptySamples();
    for (let i = 1; i <= 4200; i++) { samples.t.push(i); samples.wall.push(i); samples.power.push(180); samples.hr.push(72); }
    expect(why(heartDrift({ samples }))).toBe('noHeart');
  });

  it('copes with hills and a short stop', () => {
    expect(share(ride(90, (m) => ({ power: m % 10 < 6 ? 200 : 140, hr: 140 + m / 15 }), { stop: 120 }))).toBeGreaterThan(0.01);
  });

  it('lists the readings of the last half year, oldest first', () => {
    const drift = ride(70, () => ({}));
    const at = (startedAt: string, o = {}) => ({ startedAt, demo: false, drift, ...o });
    const list = driftHistory([
      at('2026-12-20T10:00:00Z'), at('2026-11-20T10:00:00Z'), at('2026-01-20T10:00:00Z'),
      at('2026-12-21T10:00:00Z', { demo: true }), at('2026-12-22T10:00:00Z', { drift: { ok: false, why: 'short' } }),
    ], new Date('2026-12-27T12:00:00Z'));
    expect(list.map((x) => x.startedAt.slice(0, 10))).toEqual(['2026-11-20', '2026-12-20']);
  });
});
