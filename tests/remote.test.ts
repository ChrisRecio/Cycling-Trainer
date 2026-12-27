import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { homeAddresses, isPrivate, Remote } from '../src/main/remote';
import type { RemoteState } from '../src/shared/remote';

let dir: string;
let remote: Remote;
let asked: string[];
const make = () => new Remote({ dataDir: dir, pageDir: path.join(import.meta.dirname, '../src/remote'), tell: () => {}, command: (c) => asked.push(c), local: true });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ct-remote-')); asked = []; remote = make(); });
afterEach(async () => { await remote.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const state: RemoteState = {
  paused: false, watts: '200', heart: '140', cadence: '90', speed: '30 km/h', grade: '1.0%', left: '5 km', time: '1:00', goal: null,
  can: ['pause', 'camera', 'end'], holding: false, tucked: false,
};
const get = (url: string, key?: string) => fetch(remote.status.urls[0] + url, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
const post = (url: string, data: object, key?: string, type = 'application/json') => fetch(remote.status.urls[0] + url, {
  method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': type, 'User-Agent': 'Mozilla/5.0 (iPhone)', ...(key && { Authorization: `Bearer ${key}` }) },
});
async function pairUp(): Promise<string> {
  remote.pair(true);
  return ((await (await post('/pair', { code: remote.status.code })).json()) as { key: string }).key;
}

describe('phone remote', () => {
  it('does not listen until it is switched on, and stops when switched off', async () => {
    await remote.start();
    expect(remote.status).toMatchObject({ on: false, urls: [] });
    await remote.set(true);
    const [url] = remote.status.urls;
    expect((await fetch(url)).status).toBe(200);
    await remote.set(false);
    await expect(fetch(url)).rejects.toThrow();
  });

  it('pairs a phone once with the number shown, and remembers it', async () => {
    await remote.set(true);
    expect((await post('/pair', { code: '000000' })).status).toBe(403); // nothing is being paired
    remote.pair(true);
    const { code } = remote.status;
    const key = ((await (await post('/pair', { code })).json()) as { key: string }).key;
    expect(remote.status).toMatchObject({ code: null, phones: [{ name: 'iPhone' }] });
    expect((await post('/pair', { code })).status).toBe(403);
    expect(fs.readFileSync(path.join(dir, 'remote.json'), 'utf8')).not.toContain(key);
    await remote.close();
    remote = make();
    await remote.start();
    expect((await get('/state', key)).status).toBe(200);
    remote.forget(remote.status.phones[0].id);
    expect((await get('/state', key)).status).toBe(401);
  });

  it('gives up on a number after five wrong tries', async () => {
    await remote.set(true);
    remote.pair(true);
    const { code } = remote.status;
    for (let i = 0; i < 5; i++) expect((await post('/pair', { code: code === '111111' ? '222222' : '111111' })).status).toBe(403);
    expect(remote.status.code).toBeNull();
    expect((await post('/pair', { code })).status).toBe(403);
  });

  it('passes on only what the ride offers, and only from a paired phone', async () => {
    await remote.set(true);
    const key = await pairUp();
    expect(await (await get('/state', key)).json()).toEqual({ ride: null });
    expect((await post('/command', { command: 'pause' }, key)).status).toBe(409);
    remote.show(state);
    expect(await (await get('/state', key)).json()).toEqual({ ride: state });
    expect((await get('/state')).status).toBe(401);
    expect((await post('/command', { command: 'pause' })).status).toBe(401);
    expect((await post('/command', { command: 'pause' }, 'wrong')).status).toBe(401);
    expect((await post('/command', { command: 'skip' }, key)).status).toBe(409);
    expect((await post('/command', { command: 'format' }, key)).status).toBe(400);
    expect((await post('/command', { command: 'pause' }, key, 'text/plain')).status).toBe(415);
    expect((await post('/command', { command: 'x'.repeat(5000) }, key)).status).toBe(413);
    expect(asked).toEqual([]);
    expect((await post('/command', { command: 'pause' }, key)).status).toBe(200);
    expect(asked).toEqual(['pause']);
  });

  it('turns away names that point here, and files outside its page', async () => {
    await remote.set(true);
    const { port } = new URL(remote.status.urls[0]);
    const status = (p: string, host: string) => new Promise((done) => {
      http.get({ host: '127.0.0.1', port, path: p, headers: { host } }, (r) => { r.resume(); done(r.statusCode); });
    });
    expect(await status('/', 'evil.example:80')).toBe(403);
    expect(await status('/', `127.0.0.1:${port}`)).toBe(200);
    expect(await status('/../remote.json', `127.0.0.1:${port}`)).toBe(401);
  });

  it('knows home addresses', () => {
    for (const a of ['192.168.1.5', '10.0.0.2', '172.20.1.1', '::ffff:192.168.0.9', '127.0.0.1']) expect(isPrivate(a)).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '192.169.1.1', '2001:db8::1']) expect(isPrivate(a)).toBe(false);
    const net = (address: string, internal = false) => [{ address, internal, family: 'IPv4' }] as never;
    expect(homeAddresses({ 'vEthernet (WSL)': net('172.20.0.1'), 'Wi-Fi': net('192.168.1.5'), lo: net('127.0.0.1', true), VPN: net('25.1.1.1') }))
      .toEqual(['192.168.1.5', '172.20.0.1']);
  });
});
