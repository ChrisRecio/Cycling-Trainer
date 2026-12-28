import { interpolate } from './rides';

/** The weather expected on race day. It changes the pacing plan and its race-day time, never the ride itself. */
export interface Conditions {
  /** Wind as forecasts give it, 10 metres up, in m/s. */
  wind: number;
  /** Where the wind blows from, in degrees clockwise from north. */
  from: number;
  /** Air temperature in °C. */
  temp: number;
  /** Two weeks or more of riding in such heat. */
  usedToHeat: boolean;
}

/** No wind, and the temperature the ride's own air has. */
export const CALM: Conditions = { wind: 0, from: 270, temp: 15, usedToHeat: false };
export const WIND_MAX = 15;
export const TEMP_RANGE = { min: 0, max: 38 };
export const WINDS = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West',
  'Northwest'].map((name, i) => ({ name, from: i * 45 }));

export function cleanConditions(c: Partial<Conditions> | null | undefined): Conditions {
  const num = (v: unknown, lo: number, hi: number, fallback: number) =>
    (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
  return {
    wind: num(c?.wind, 0, WIND_MAX, CALM.wind), from: num(c?.from, 0, 359, CALM.from),
    temp: num(c?.temp, TEMP_RANGE.min, TEMP_RANGE.max, CALM.temp), usedToHeat: c?.usedToHeat === true,
  };
}

/** Nothing to work out: race day is like the ride. */
export const isCalm = (c: Conditions): boolean => !c.wind && c.temp === CALM.temp;

/** Between hedges and trees, wind a metre above the road is about half of what it is 10 metres up. */
const AT_RIDER = 0.5;

/** The wind a rider meets, in m/s: `head` from the front, less than 0 from behind, and `cross` from the side. */
export interface Wind { head: number; cross: number }

/** `heading` is the way of the road, in radians counter-clockwise from east. */
export function windOn(c: Conditions, heading: number): Wind {
  const angle = heading + (c.from * Math.PI) / 180;
  return { head: c.wind * AT_RIDER * Math.sin(angle), cross: c.wind * AT_RIDER * Math.cos(angle) };
}

/** Warm air is thinner: its density as a share of that at 15 °C. */
export const airShare = (temp: number): number => 288.15 / (273.15 + temp);

/**
 * Share of power lost to heat. Up to 32 °C from 40 km time trials (Peiffer and Abbiss 2011, and 6.5% at
 * 32 °C in Tatterson 2000), at 36 °C from 43 km ones (Racinais 2015: 16% on the first day, 3% after two weeks).
 * Those took about an hour; nobody has measured a whole Ironman this way.
 */
const HEAT = { temp: [17, 22, 27, 32, 36], loss: [0, 0.015, 0.022, 0.062, 0.16] };
const USED_TO_IT = 0.23;

export function heatLoss(c: Pick<Conditions, 'temp' | 'usedToHeat'>): number {
  return interpolate(HEAT.temp, HEAT.loss, c.temp) * (c.usedToHeat ? USED_TO_IT : 1);
}
