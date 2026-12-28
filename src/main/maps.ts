import { nativeImage, session } from 'electron';
import { heightOf, heightPixels, HEIGHT_ZOOM, TILE_SIZE, type Leg, type LonLat, type Place } from '../shared/drawn';

/** Automated checks use a stand-in on the same machine, so they never burden the real services. */
const TESTING = !!process.env.CYCLING_TRAINER_TEST_DIR;
const STAND_IN = TESTING ? process.env.CYCLING_TRAINER_TEST_MAP ?? 'http://127.0.0.1:9' : undefined;
const TILES = STAND_IN ? `${STAND_IN}/tile` : 'https://tile.openstreetmap.org';
const ROUTES = STAND_IN ? `${STAND_IN}/route` : 'https://routing.openstreetmap.de/routed-bike/route/v1/driving';
const PLACES = STAND_IN ? `${STAND_IN}/search` : 'https://nominatim.openstreetmap.org/search';
const HEIGHTS = STAND_IN ? `${STAND_IN}/height` : 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

const WAIT_MS = 15_000;
const GAP_MS = STAND_IN ? 0 : 1100; // both services ask for at most one question a second
const AT_ONCE = 6;
const KEEP_HEIGHTS = 60; // tiles, about 25 MB

declare const __APP_VERSION__: string;

const whole = (...v: unknown[]) => v.every((x) => Number.isInteger(x) && (x as number) >= 0);
const isPlace = (p: unknown): p is LonLat => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v))
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85;

/** Fetches maps, ways and heights for drawing a route. Nothing is asked for until the rider opens the map. */
export class Maps {
  private asking: Promise<unknown> = Promise.resolve();
  private readonly heightTiles = new Map<string, Promise<Buffer>>();

  /** Kept on disk for as long as the server allows, which is what OpenStreetMap asks of apps. */
  private async get(url: string): Promise<Response> {
    let r: Response;
    try {
      r = await session.fromPartition('persist:maps').fetch(url, {
        headers: { 'User-Agent': `CyclingTrainer/${__APP_VERSION__}` }, credentials: 'omit', signal: AbortSignal.timeout(WAIT_MS),
      });
    } catch { throw new Error('The map service cannot be reached. Check your internet connection.'); }
    if (r.status === 429 || r.status === 403) throw new Error('The map service is not taking requests right now. Try again in a while.');
    return r;
  }

  /** Questions wait for each other. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const answer = this.asking.then(work);
    this.asking = answer.catch(() => {}).then(() => new Promise((r) => { setTimeout(r, GAP_MS); }));
    return answer;
  }

  async tile(zoom: number, x: number, y: number): Promise<Uint8Array> {
    if (!whole(zoom, x, y) || zoom > 19 || x >= 2 ** zoom || y >= 2 ** zoom) throw new Error('No such map tile.');
    const r = await this.get(`${TILES}/${zoom}/${x}/${y}.png`);
    if (!r.ok) throw new Error('This part of the map could not be loaded.');
    return new Uint8Array(await r.arrayBuffer());
  }

  find(words: string): Promise<Place[]> {
    const q = String(words).trim().slice(0, 200);
    if (!q) return Promise.resolve([]);
    return this.inTurn(async () => {
      const r = await this.get(`${PLACES}?${new URLSearchParams({ q, format: 'jsonv2', limit: '5' })}`);
      if (!r.ok) throw new Error('The search did not work. Try again.');
      return (await r.json() as { display_name?: unknown; lon?: unknown; lat?: unknown }[])
        .map((p) => ({ name: String(p.display_name), at: [Number(p.lon), Number(p.lat)] as LonLat })).filter((p) => isPlace(p.at));
    });
  }

  route(from: LonLat, to: LonLat): Promise<Leg> {
    if (!isPlace(from) || !isPlace(to)) throw new Error('No such place.');
    const text = (p: LonLat) => p.map((v) => v.toFixed(6)).join(',');
    return this.inTurn(async () => {
      const r = await this.get(`${ROUTES}/${text(from)};${text(to)}?overview=full&geometries=geojson`);
      const answer = await r.json().catch(() => null) as { routes?: { geometry?: { coordinates?: unknown[] } }[] } | null;
      const line = answer?.routes?.[0]?.geometry?.coordinates?.filter(isPlace) ?? [];
      if (line.length < 2) throw new Error('No road was found there. Click nearer to one, or switch off “Follow roads”.');
      return line;
    });
  }

  async heights(points: LonLat[]): Promise<number[]> {
    const at = points.map(heightPixels);
    const need = [...new Set(at.flat().map((p) => p.tile))];
    const tiles = new Map<string, Buffer>();
    const work = async () => { for (let t = need.pop(); t; t = need.pop()) tiles.set(t, await this.heightTile(t)); };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    return at.map((four) => four.reduce((sum, { tile, px, py, share }) => {
      const data = tiles.get(tile)!;
      const i = (py * TILE_SIZE + px) * 4; // blue, green, red
      return sum + share * heightOf(data[i + 2], data[i + 1], data[i]);
    }, 0));
  }

  private heightTile(name: string): Promise<Buffer> {
    const have = this.heightTiles.get(name);
    if (have) return have;
    const got = this.get(`${HEIGHTS}/${HEIGHT_ZOOM}/${name}.png`).then(async (r) => {
      const image = r.ok ? nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer())) : null;
      const { width, height } = image?.getSize() ?? { width: 0, height: 0 };
      if (width !== TILE_SIZE || height !== TILE_SIZE) throw new Error('The heights along this route could not be loaded. Try again.');
      return image!.toBitmap();
    });
    this.heightTiles.set(name, got);
    got.catch(() => this.heightTiles.delete(name));
    while (this.heightTiles.size > KEEP_HEIGHTS) this.heightTiles.delete(this.heightTiles.keys().next().value!);
    return got;
  }
}
