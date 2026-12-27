/** Time of year for a ride. Like the weather, it changes only what you see and hear. */
export const SEASONS = [
  { id: 'spring', name: 'Spring' },
  { id: 'summer', name: 'Summer' },
  { id: 'autumn', name: 'Autumn' },
  { id: 'winter', name: 'Winter' },
] as const;
export type Season = (typeof SEASONS)[number]['id'];
/** `date` follows the calendar. */
export type SeasonChoice = Season | 'date';

export const isSeason = (v: unknown): v is SeasonChoice => v === 'date' || SEASONS.some((s) => s.id === v);

/** The season at a latitude: north of the equator March to May is spring, and south of it autumn. */
export function pickSeason(c: SeasonChoice, latitude: number, today = new Date()): Season {
  if (c !== 'date') return c;
  const quarter = Math.floor(((today.getMonth() + 10) % 12) / 3); // 0 from March
  return SEASONS[(quarter + (latitude < 0 ? 2 : 0)) % 4].id;
}
