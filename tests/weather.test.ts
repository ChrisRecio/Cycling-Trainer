import { describe, expect, it } from 'vitest';
import { isWeather, pickWeather, WEATHERS } from '../src/shared/weather';

describe('weather', () => {
  it('keeps your choice, and can surprise you with any kind', () => {
    expect(pickWeather('rain', 0)).toBe('rain');
    const seen = new Set([0, 0.2, 0.4, 0.6, 0.8, 1].map((r) => pickWeather('surprise', r)));
    expect(seen.size).toBe(WEATHERS.length);
  });

  it('refuses unknown values from a settings file', () => {
    expect(isWeather('evening')).toBe(true);
    expect(isWeather('surprise')).toBe(true);
    expect(isWeather('snow')).toBe(false);
    expect(isWeather(undefined)).toBe(false);
  });
});
