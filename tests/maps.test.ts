import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TILE_SIZE } from '../src/shared/drawn';

const net = vi.hoisted(() => ({ asked: [] as string[], answer: (_url: string): Response | Promise<Response> => new Response('{}'), size: 256 }));
vi.mock('electron', () => ({
  session: { fromPartition: () => ({ fetch: async (url: string) => { net.asked.push(url); return net.answer(url); } }) },
  nativeImage: { createFromBuffer: () => ({
    getSize: () => ({ width: net.size, height: net.size }),
    // 100 metres everywhere, in the order Windows keeps colours: blue, green, red.
    toBitmap: () => Buffer.alloc(TILE_SIZE * TILE_SIZE * 4, Buffer.from([0, 100, 128, 255])),
  }) },
}));
vi.stubGlobal('__APP_VERSION__', '1.2.3');
vi.stubEnv('CYCLING_TRAINER_TEST_DIR', '/tmp');
const { Maps } = await import('../src/main/maps');

let maps: InstanceType<typeof Maps>;
beforeEach(() => { maps = new Maps(); net.asked = []; net.size = TILE_SIZE; });
afterEach(() => { net.answer = () => new Response('{}'); });
const json = (v: unknown) => () => new Response(JSON.stringify(v));

describe('maps for drawing a route', () => {
  it('fetches squares that exist, and no others', async () => {
    net.answer = () => new Response(new Uint8Array([1, 2]));
    expect(await maps.tile(3, 7, 0)).toEqual(new Uint8Array([1, 2]));
    expect(net.asked).toEqual(['http://127.0.0.1:9/tile/3/7/0.png']);
    for (const [z, x, y] of [[3, 8, 0], [20, 0, 0], [3, 0.5, 0], [3, 0, -1]]) await expect(maps.tile(z, x, y)).rejects.toThrow('No such map tile');
    net.answer = () => new Response('', { status: 500 });
    await expect(maps.tile(1, 0, 0)).rejects.toThrow('could not be loaded');
  });

  it('finds places, and leaves out answers without one', async () => {
    net.answer = json([{ display_name: 'Jay', lon: '-73.7', lat: '44.3' }, { display_name: 'Nowhere', lon: 'x', lat: '1' }]);
    expect(await maps.find(' Jay ')).toEqual([{ name: 'Jay', at: [-73.7, 44.3] }]);
    expect(net.asked[0]).toContain('q=Jay');
    expect(await maps.find('  ')).toEqual([]);
    net.answer = () => new Response('', { status: 500 });
    await expect(maps.find('Jay')).rejects.toThrow('Try again');
  });

  it('follows roads, or says that there is none', async () => {
    net.answer = json({ routes: [{ geometry: { coordinates: [[-74, 44], [-74.1, 44.1], 'x'] } }] });
    expect(await maps.route([-74, 44], [-74.1, 44.1])).toEqual([[-74, 44], [-74.1, 44.1]]);
    net.answer = () => new Response('<html>');
    await expect(maps.route([-74, 44], [-74.1, 44.1])).rejects.toThrow('No road was found');
    expect(() => maps.route([-74, 89], [0, 0])).toThrow('No such place');
  });

  it('says whether the service is out of reach or busy', async () => {
    net.answer = () => { throw new Error('offline'); };
    await expect(maps.tile(1, 0, 0)).rejects.toThrow('internet connection');
    net.answer = () => new Response('', { status: 429 });
    await expect(maps.tile(1, 0, 0)).rejects.toThrow('not taking requests');
  });

  it('reads heights, asks for each square once, and again after a failure', async () => {
    net.size = 1;
    await expect(maps.heights([[-74, 44]])).rejects.toThrow('heights');
    net.size = TILE_SIZE;
    const [a, b] = await maps.heights([[-74, 44], [-74.0001, 44]]);
    expect(a).toBeCloseTo(100, 5);
    expect(b).toBeCloseTo(100, 5);
    const before = net.asked.length;
    await maps.heights([[-74, 44]]);
    expect(net.asked).toHaveLength(before);
    await maps.heights(Array.from({ length: 70 }, (_, i) => [-74 + i * 0.1, 44]));
    await maps.heights([[-74, 44]]);
    expect(net.asked.length, 'the oldest squares were let go').toBeGreaterThan(before + 70);
  });
});
