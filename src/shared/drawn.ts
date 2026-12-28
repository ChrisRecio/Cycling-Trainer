/** Routes drawn on a map: the tile arithmetic, heights from tiles, and the finished course. */
import { haversine, type CourseFile } from './course';
import { closes, evenly, round, smooth } from './gpx';

export type LonLat = [number, number];

/** One stretch between two points the rider chose, along the road or straight. */
export type Leg = LonLat[];

export interface Place { name: string; at: LonLat }

export const DRAWN_MAX_KM = 200;
export const HEIGHT_ZOOM = 13;
export const TILE_SIZE = 256;

/** Place on the world map in pixels at a zoom level. */
export function toPixels([lon, lat]: LonLat, zoom: number): { x: number; y: number } {
  const size = TILE_SIZE * 2 ** zoom;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size };
}

export function fromPixels(x: number, y: number, zoom: number): LonLat {
  const size = TILE_SIZE * 2 ** zoom;
  return [(x / size) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI];
}

export const lengthOfLine = (points: LonLat[]): number =>
  points.reduce((sum, p, i) => (i ? sum + haversine(...points[i - 1], ...p) : 0), 0);

/** The four height tiles' pixels around a place, with the share of each. */
export function heightPixels(p: LonLat): { tile: string; px: number; py: number; share: number }[] {
  const { x, y } = toPixels(p, HEIGHT_ZOOM);
  const [i, j] = [Math.floor(x - 0.5), Math.floor(y - 0.5)];
  const [u, v] = [x - 0.5 - i, y - 0.5 - j];
  return [[i, j, (1 - u) * (1 - v)], [i + 1, j, u * (1 - v)], [i, j + 1, (1 - u) * v], [i + 1, j + 1, u * v]].map(([a, b, share]) => ({
    tile: `${Math.floor(a / TILE_SIZE)}/${Math.floor(b / TILE_SIZE)}`, px: ((a % TILE_SIZE) + TILE_SIZE) % TILE_SIZE,
      py: ((b % TILE_SIZE) + TILE_SIZE) % TILE_SIZE, share,
  }));
}

/** Metres above sea level from the colour of a "terrarium" height tile. */
export const heightOf = (r: number, g: number, b: number): number => r * 256 + g + b / 256 - 32768;

/**
 * Chosen by comparing with the laser-measured heights of two bundled courses: 90 m of smoothing gives
 * the same climbing within 2 and 7 percent. Dips up to 90 m long are bridges, where the model shows the river.
 */
const SMOOTH = 6;
const BRIDGE = 3;

function closeGaps(z: number[], half: number): number[] {
  const over = (v: number[], pick: (...n: number[]) => number) => v.map((_, i) => pick(...v.slice(Math.max(0, i - half), i + half + 1)));
  return over(over(z, Math.max), Math.min);
}

/** The road as evenly spaced points, ready for looking up heights. */
export function drawnPoints(legs: Leg[]): LonLat[] {
  const line = legs.flat();
  if (line.length < 2 || lengthOfLine(line) < 500) throw new Error('The route has to be at least 500 metres long.');
  if (lengthOfLine(line) > DRAWN_MAX_KM * 1000) throw new Error(`The route can be at most ${DRAWN_MAX_KM} km long.`);
  return evenly(line.map(([lon, lat]) => [lon, lat, 0])).map(([lon, lat]) => [lon, lat]);
}

export const ATTRIBUTION = 'Road and map: © OpenStreetMap contributors. Heights: Terrain Tiles, with data from USGS, NASA, NOAA, EU-DEM and others.';

export function drawnCourse(points: LonLat[], heights: number[], name: string, id: string): CourseFile {
  const z = smooth(closeGaps(heights, BRIDGE), SMOOTH, closes(points, heights));
  return {
    id, name: name.trim().slice(0, 80) || 'My route', location: 'Drawn by you', laps: 10, theme: 'adirondack', markers: [], roads: [],
    attribution: ATTRIBUTION, points: points.map(([lon, lat], i) => [round(lon, 6), round(lat, 6), round(z[i], 2)]),
  };
}
