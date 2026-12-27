import type { RideHeader, RideSamples, Ride } from '../shared/rides';
import { SAMPLE_KEYS } from '../shared/rides';
import type { LonLat } from '../shared/drawn';
import type { TrainerLoad } from '../shared/fec';

/**
 * Checks on what the screens send. Each one returns the value, or throws when it is something else.
 * They look at the shape of a ride and not at every number in it, because a ride with one odd second must still be saved.
 */
export type Check<T> = (v: unknown) => T;
/** One check for each thing a request comes with. */
export type Checks<A extends unknown[]> = { [I in keyof A]-?: Check<A[I]> };

const wrong = (what: string): never => { throw new TypeError(`The app asked for something it cannot do: ${what}.`); };
const when = <T>(what: string, test: (v: unknown) => boolean): Check<T> => (v) => (test(v) ? v as T : wrong(`expected ${what}`));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const text = when<string>('text', (v) => typeof v === 'string' && v.length < 10_000);
export const flag = when<boolean>('yes or no', (v) => typeof v === 'boolean');
export const count = when<number>('a whole number', (v) => Number.isSafeInteger(v) && (v as number) >= 0);
export const bytes = when<Uint8Array>('a file', (v) => v instanceof Uint8Array);
/** For values whose owner looks inside them, such as settings and workouts. */
export const thing = <T extends object>(): Check<T> => when<T>('an object', isObject);
export const list = <T>(item: Check<T>): Check<T[]> => (v) => (Array.isArray(v) ? v.map(item) : wrong('expected a list'));
export const orNothing = <T>(check: Check<T>): Check<T | null | undefined> => (v) => (v === null || v === undefined ? v : check(v));
export const orNull = <T>(check: Check<T>): Check<T | null> => (v) => (v === null ? null : check(v));
export const oneOf = <T extends string>(names: readonly T[]): Check<T> => when<T>(names.join(' or '), (v) => names.includes(v as T));

export const place = when<LonLat>('a place', (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)
  && Math.abs(v[0] as number) <= 180 && Math.abs(v[1] as number) <= 90);

export const samples = when<RideSamples>('seconds of a ride', (v) => {
  if (!isObject(v) || !Array.isArray(v.t)) return false;
  const { length } = v.t;
  return SAMPLE_KEYS.every((k) => Array.isArray(v[k]) && v[k].length === length);
});

const isHeader = (v: unknown): v is Record<string, unknown> => isObject(v) && typeof v.id === 'string' && typeof v.courseId === 'string'
  && typeof v.courseName === 'string' && !Number.isNaN(Date.parse(String(v.startedAt)));
export const rideHeader = when<RideHeader>('the start of a ride', isHeader);
export const wholeRide: Check<Ride> = (v) => {
  if (!isHeader(v) || typeof v.seconds !== 'number' || !Array.isArray(v.efforts)) return wrong('expected a ride');
  samples(v.samples);
  return v as unknown as Ride;
};

/** Null when it makes no sense, because this comes several times a second and nobody waits for the answer. */
export function trainerLoad(v: unknown): TrainerLoad | null {
  if (!isObject(v)) return null;
  const { watts, grade, air, crr } = v;
  if (watts !== undefined) return Number.isFinite(watts) ? { watts: watts as number } : null;
  if (!Number.isFinite(grade)) return null;
  const extra = (x: unknown) => (Number.isFinite(x) ? x as number : undefined);
  return { grade: grade as number, air: extra(air), crr: extra(crr) };
}

/** Runs every check over what came with a request. */
export function checked<A extends unknown[]>(checks: Checks<A>, given: unknown[]): A {
  return (checks as Check<unknown>[]).map((check, i) => check(given[i])) as A;
}
