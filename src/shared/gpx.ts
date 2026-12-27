import { haversine, type CourseFile } from './course';

export const SPACING = 15; // metres between output points
const SMOOTH_SIGMA = 3; // output points; recorded elevation is noisy

function decode(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
}

/** The same line with a point every 15 metres. */
export function evenly(line: [number, number, number][]): [number, number, number][] {
  const pts: [number, number, number][] = [];
  const cum: number[] = [];
  for (const p of line) {
    const prev = pts[pts.length - 1];
    const step = prev ? haversine(prev[0], prev[1], p[0], p[1]) : 0;
    if (prev && step < 0.5) continue;
    pts.push(p);
    cum.push((cum[cum.length - 1] ?? 0) + step);
  }
  const total = cum[cum.length - 1] ?? 0;
  if (total < 500) throw new Error('This route is shorter than 500 metres.');

  const n = Math.round(total / SPACING) + 1;
  const out: [number, number, number][] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = (i / (n - 1)) * total;
    while (j < pts.length - 2 && cum[j + 1] < d) j++;
    const f = Math.min(1, Math.max(0, (d - cum[j]) / (cum[j + 1] - cum[j])));
    out.push([0, 1, 2].map((k) => pts[j][k] + f * (pts[j + 1][k] - pts[j][k])) as [number, number, number]);
  }
  return out;
}

/** Turn a GPX track or route into a rideable course. */
export function parseGpx(xml: string, fallbackName: string, id: string): CourseFile {
  if (!/<gpx[\s>]/i.test(xml)) throw new Error('This is not a GPX file.');
  const tag = /<(?:\w+:)?trkpt[\s>]/i.test(xml) ? 'trkpt' : 'rtept';
  const re = new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'gi');
  const raw: [number, number, number][] = [];
  for (const m of xml.matchAll(re)) {
    const lat = Number(/\blat\s*=\s*["']([^"']+)/i.exec(m[1])?.[1] ?? NaN);
    const lon = Number(/\blon\s*=\s*["']([^"']+)/i.exec(m[1])?.[1] ?? NaN);
    const ele = Number(/<(?:\w+:)?ele>\s*([^<\s]+)/i.exec(m[2] ?? '')?.[1] ?? NaN);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) raw.push([lon, lat, ele]);
  }
  if (raw.length < 2) throw new Error('No track was found in this GPX file.');
  const withEle = raw.filter((p) => Number.isFinite(p[2]));
  if (withEle.length < raw.length * 0.5) {
    throw new Error('This GPX file has no elevation, so the trainer could not follow the hills. Export it again with elevation included.');
  }

  const out = evenly(withEle);
  const heights = out.map((p) => p[2]);
  const height = smooth(heights, SMOOTH_SIGMA, closes(out.map(([lon, lat]) => [lon, lat]), heights));
  const points = out.map((p, i): [number, number, number] =>
    [round(p[0], 6), round(p[1], 6), round(height[i], 2)]);

  const name = /<(?:trk|rte|metadata)>[\s\S]*?<name>([\s\S]*?)<\/name>/i.exec(xml)?.[1];
  return {
    id, name: (name && decode(name)) || fallbackName, location: 'Imported GPX',
    laps: 10, theme: 'adirondack', markers: [], roads: [], points,
  };
}

export function round(v: number, digits: number): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

/** Whether a line of evenly spaced points ends where it began, by the same measure as a finished course. */
export function closes(line: [number, number][], z: number[]): boolean {
  const [a, b] = [line[0], line[line.length - 1]];
  return haversine(a[0], a[1], b[0], b[1]) < 60 && Math.abs(z[0] - z[z.length - 1]) < 5;
}

/**
 * Heights averaged with a bell-shaped weight `sigma` points wide. A loop is averaged across its start line,
 * or on a hillside its two ends would come out at different heights.
 */
export function smooth(z: number[], sigma: number, loop = false): number[] {
  const lap = z.length - 1; // the last point is the first one again
  const r = sigma * 3;
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  return z.map((_, i) => {
    let sum = 0;
    let w = 0;
    for (let o = -r; o <= r; o++) {
      const at = loop ? (((i + o) % lap) + lap) % lap : i + o;
      if (at < 0 || at >= z.length) continue;
      sum += z[at] * k[o + r];
      w += k[o + r];
    }
    return sum / w;
  });
}
