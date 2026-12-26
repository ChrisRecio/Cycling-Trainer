/** Light and weather for a ride. They change only what you see and hear. */
export const WEATHERS = [
  { id: 'day', name: 'Sunny afternoon' },
  { id: 'morning', name: 'Misty morning' },
  { id: 'evening', name: 'Golden evening' },
  { id: 'overcast', name: 'Overcast' },
  { id: 'rain', name: 'Rain' },
] as const;
export type Weather = (typeof WEATHERS)[number]['id'];
/** `surprise` picks one for each ride. */
export type WeatherChoice = Weather | 'surprise';

export const isWeather = (v: unknown): v is WeatherChoice => v === 'surprise' || WEATHERS.some((w) => w.id === v);
export const pickWeather = (c: WeatherChoice, random = Math.random()): Weather =>
  (c === 'surprise' ? WEATHERS[Math.min(WEATHERS.length - 1, Math.floor(random * WEATHERS.length))].id : c);
