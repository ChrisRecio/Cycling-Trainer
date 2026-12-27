import { Encoder, Profile } from '@garmin/fitsdk';
import { describe, expect, it } from 'vitest';
import { parseWorkoutFile } from '../src/shared/workoutFiles';

const bytes = (s: string) => new TextEncoder().encode(s);
const course = (columns: string, data: string, head = '') => `[COURSE HEADER]\r\nVERSION = 2\r\nUNITS = ENGLISH\r\nDESCRIPTION = Two hills\r\nFILE NAME = x\r\n${head}MINUTES ${columns}\r\n[END COURSE HEADER]\r\n[COURSE DATA]\r\n${data.trim().replace(/ *\n */g, '\r\n')}\r\n[END COURSE DATA]\r\n[COURSE TEXT]\r\n10\tGo\t5\r\n[END COURSE TEXT]`;
const read = (kind: string, text: string) => parseWorkoutFile(bytes(text), `.${kind}`, 'fallback', 'w1');
const ftp = (value: number) => ({ unit: 'ftp', value });
const watts = (value: number) => ({ unit: 'watts', value });

describe('.erg and .mrc files', () => {
  it('reads ramps, steady parts and intervals', () => {
    const w = read('mrc', course('PERCENT', `
      0.00\t40.00
      10.00\t70.00
      10.00\t100
      13.00\t100
      13.00\t50
      15.00\t50
      15.00\t100
      18.00\t100
      18.00\t50
      20.00\t50
      20.00\t75
      25.00\t75
      25.00\t75
      30.00\t75
      30.00\t60
      35.50\t40`));
    expect(w).toMatchObject({ id: 'w1', name: 'Two hills' });
    expect(w.steps).toEqual([
      { kind: 'warmup', seconds: 600, from: ftp(40), to: ftp(70) },
      { kind: 'intervals', repeat: 2, on: { seconds: 180, target: ftp(100) }, off: { seconds: 120, target: ftp(50) } },
      { kind: 'steady', seconds: 600, target: ftp(75) },
      { kind: 'cooldown', seconds: 330, from: ftp(60), to: ftp(40) },
    ]);
  });

  it('keeps watts, unless the file says which FTP they were for', () => {
    const data = '0 150\n5 150\n5.02 200\n10 200';
    expect(read('ERG', course('WATTS', data)).steps).toEqual([
      { kind: 'steady', seconds: 300, target: watts(150) }, { kind: 'steady', seconds: 300, target: watts(200) },
    ]);
    expect(read('erg', course('WATTS', data, 'FTP=250\r\n')).steps[0]).toEqual({ kind: 'steady', seconds: 300, target: ftp(60) });
  });

  it('explains what is wrong with a file it cannot use', () => {
    expect(() => read('erg', '<workout_file/>')).toThrow(/not an \.erg/);
    expect(() => read('erg', course('WATTS', '0 100\n5 lots'))).toThrow(/cannot be read: 5 lots/);
    expect(() => read('erg', course('WATTS', '5 100\n1 100'))).toThrow(/backwards/);
    expect(() => read('erg', course('WATTS', '0 100'))).toThrow(/no workout steps/);
  });

  it('still reads Zwift files', () => {
    expect(read('zwo', '<workout_file><workout><SteadyState Duration="60" Power="0.6"/></workout></workout_file>').steps).toHaveLength(1);
  });
});

/** A workout file made by Garmin's own library. */
function fit(steps: Record<string, unknown>[], about: Record<string, unknown> = {}): Uint8Array {
  const e = new Encoder();
  // The library's types leave out every field but the common ones.
  const add = (kind: number, fields: Record<string, unknown>) => e.onMesg(kind, fields as never);
  add(Profile.MesgNum.FILE_ID, { type: 'workout', manufacturer: 'garmin', product: 1, serialNumber: 1, timeCreated: new Date('2026-12-26T12:00:00Z') });
  add(Profile.MesgNum.WORKOUT, { wktName: 'Garmin intervals', sport: 'cycling', numValidSteps: steps.length, ...about });
  steps.forEach((s, messageIndex) => add(Profile.MesgNum.WORKOUT_STEP, { messageIndex, ...s }));
  return e.close();
}
const time = (seconds: number) => ({ durationType: 'time', durationValue: seconds * 1000 });
const power = (low: number, high: number) => ({ targetType: 'power', targetValue: 0, customTargetValueLow: low, customTargetValueHigh: high });
const readFit = (b: Uint8Array) => parseWorkoutFile(b, '.FIT', 'fallback', 'w1');

describe('.fit workouts', () => {
  it('reads shares of FTP, watts, zones and repeats', () => {
    const w = readFit(fit([
      { ...time(600), ...power(50, 60), intensity: 'warmup' },
      { ...time(180), ...power(1290, 1310), intensity: 'active' },
      { ...time(120), targetType: 'power', targetValue: 1, intensity: 'rest' },
      { durationType: 'repeatUntilStepsCmplt', durationValue: 1, targetType: 'open', targetValue: 4 },
      { ...time(60), targetType: 'cadence', targetValue: 0, customTargetValueLow: 90, customTargetValueHigh: 100, secondaryTargetType: 'power', secondaryTargetValue: 3 },
      { durationType: 'open', targetType: 'open', intensity: 'cooldown' },
    ]));
    expect(w.name).toBe('Garmin intervals');
    expect(w.description).toMatch(/lap button are 5 minutes/);
    expect(w.steps).toEqual([
      { kind: 'steady', seconds: 600, target: ftp(55) },
      { kind: 'intervals', repeat: 4, on: { seconds: 180, target: watts(300) }, off: { seconds: 120, target: ftp(50) } },
      { kind: 'steady', seconds: 60, target: ftp(83) }, { kind: 'free', seconds: 300 },
    ]);
  });

  it('explains what is wrong with a file it cannot use', () => {
    const good = { ...time(600), ...power(50, 60) };
    expect(() => readFit(bytes('not a fit file at all'))).toThrow(/not a FIT/);
    expect(() => readFit(fit([]))).toThrow(/does not hold a workout/);
    expect(() => readFit(fit([good], { sport: 'running' }))).toThrow(/running/);
    expect(() => readFit(fit([{ ...good, durationType: 'distance' }]))).toThrow(/after a distance/);
    expect(() => readFit(fit([{ ...time(60), targetType: 'heartRate', targetValue: 2 }]))).toThrow(/heart rate/);
    expect(() => readFit(fit([{ ...time(60), targetType: 'open' }]))).toThrow(/no power targets/);
    expect(() => readFit(fit([good]).slice(0, 60))).toThrow(/damaged|does not hold/);
  });
});
