import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { REMOTE_COMMANDS, type RemoteCommand, type RemoteState, type RemoteStatus } from '../shared/remote';

const FIRST_PORT = 8420;
const PORTS = 10;
const CODE_MS = 5 * 60_000;
const CODE_TRIES = 5;
const STATE_MS = 3000; // an older state belongs to a ride that is over
const MAX_BODY = 1000;
const MAX_PHONES = 10;

interface Phone { id: string; name: string; /** Only a hash is kept, so the file cannot be used to get in. */ hash: string }
interface Saved { on: boolean; port: number; phones: Phone[] }

const PAGES: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/remote.js': { file: 'remote.js', type: 'text/javascript; charset=utf-8' },
  '/remote.css': { file: 'remote.css', type: 'text/css; charset=utf-8' },
};

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const isIp = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

/** Addresses that only exist inside a home, or on this PC. */
export function isPrivate(address: string): boolean {
  const ip = address.replace(/^::ffff:/, '');
  if (!isIp(ip)) return ip === '::1';
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254);
}

/** This PC's own addresses, with those of virtual machines and VPNs last. */
export function homeAddresses(nets = os.networkInterfaces()): string[] {
  const virtual = /virtual|vethernet|vmware|vbox|wsl|docker|vpn|tailscale|zerotier|hamachi|tun|tap/i;
  return Object.entries(nets)
    .flatMap(([name, list]) => (list ?? []).filter((n) => n.family === 'IPv4' && !n.internal && isPrivate(n.address) && !n.address.startsWith('169.254.'))
      .map((n) => ({ address: n.address, late: virtual.test(name) ? 1 : 0 })))
    .sort((a, b) => a.late - b.late).map((n) => n.address);
}

export interface RemoteOptions {
  dataDir: string;
  /** The phone's page. */
  pageDir: string;
  tell: (s: RemoteStatus) => void;
  command: (c: RemoteCommand) => void;
  /** Automated checks stay on this machine. */
  local?: boolean;
}

/**
 * A page on the home network that lets a paired phone steer the ride. It listens only while switched on,
 * answers only private addresses, and does nothing for a phone without the key it was given when pairing.
 */
export class Remote {
  private readonly file: string;
  private readonly saved: Saved;
  private server: http.Server | null = null;
  private pairing: { code: string; until: number; tries: number; timer: ReturnType<typeof setTimeout> } | null = null;
  private latest: { state: RemoteState; at: number } | null = null;
  private problem = '';
  private closed = false;

  constructor(private readonly o: RemoteOptions) {
    this.file = path.join(o.dataDir, 'remote.json');
    let saved: Partial<Saved> = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<Saved>; } catch { /* never used, or unreadable */ }
    this.saved = {
      on: saved.on === true, port: Number.isInteger(saved.port) ? saved.port! : FIRST_PORT,
      phones: Array.isArray(saved.phones) ? saved.phones.filter((p) => typeof p?.hash === 'string') : [],
    };
  }

  get status(): RemoteStatus {
    const address = this.server?.address();
    const port = address && typeof address === 'object' ? address.port : null;
    return {
      on: this.saved.on, code: this.pairing?.code ?? null, problem: this.problem,
      urls: port ? (this.o.local ? ['127.0.0.1'] : homeAddresses()).map((a) => `http://${a}:${port}`) : [],
      phones: this.saved.phones.map(({ id, name }) => ({ id, name })),
    };
  }

  /** The app has started: carry on as it was left. */
  async start(): Promise<void> { if (this.saved.on) await this.open(); }

  async set(on: boolean): Promise<void> {
    this.saved.on = !!on;
    this.save();
    if (on) await this.open(); else await this.shut();
  }

  /** Show a number for a phone to type. It works once, for five minutes and a few tries. */
  pair(on: boolean): void {
    if (this.pairing) clearTimeout(this.pairing.timer);
    this.pairing = on && this.server ? {
      code: String(randomInt(1_000_000)).padStart(6, '0'), until: Date.now() + CODE_MS, tries: CODE_TRIES,
      timer: setTimeout(() => this.pair(false), CODE_MS).unref(),
    } : null;
    this.changed();
  }

  forget(id: string): void {
    this.saved.phones = this.saved.phones.filter((p) => p.id !== id);
    this.save();
    this.changed();
  }

  show(state: RemoteState | null): void { this.latest = state && { state, at: Date.now() }; }

  async close(): Promise<void> {
    this.closed = true;
    await this.shut();
  }

  private changed(): void { if (!this.closed) this.o.tell(this.status); }

  private save(): void {
    try {
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { flush: true });
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch (e) { console.error('Could not save the paired phones:', e); }
  }

  private async open(): Promise<void> {
    if (this.server) return;
    this.problem = '';
    const server = http.createServer((req, res) => {
      this.answer(req, res).catch((e: Error & { status?: number }) => {
        if (!res.headersSent) reply(res, e.status ?? 500, { error: e.status ? e.message : 'Something went wrong.' });
      });
    });
    server.headersTimeout = 5000;
    server.requestTimeout = 5000;
    server.maxConnections = 50;
    this.server = server;
    // Phones remember the address, so the port only changes when another program has taken it.
    const ports = this.o.local ? [0] : [this.saved.port, ...Array.from({ length: PORTS }, (_, i) => FIRST_PORT + i)];
    let last: Error | null = null;
    for (const port of ports) {
      last = await new Promise<Error | null>((done) => {
        server.once('error', done);
        server.listen(port, this.o.local ? '127.0.0.1' : '0.0.0.0', () => { server.off('error', done); done(null); });
      });
      if (this.server !== server) { server.close(); return; } // switched off meanwhile
      if (!last) {
        if (port && port !== this.saved.port) { this.saved.port = port; this.save(); }
        break;
      }
    }
    if (last) {
      this.server = null;
      this.problem = `The remote could not start: ${last.message}`;
    }
    this.changed();
  }

  private async shut(): Promise<void> {
    const { server } = this;
    this.server = null;
    if (this.pairing) clearTimeout(this.pairing.timer);
    this.pairing = null;
    this.problem = '';
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise<void>((done) => { server.close(() => done()); });
    }
    this.changed();
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!isPrivate(req.socket.remoteAddress ?? '')) { req.socket.destroy(); return; }
    // A website cannot reach this by pointing a name of its own at a home address.
    if (!isIp((req.headers.host ?? '').replace(/:\d+$/, ''))) throw refuse(403, 'Use the address shown in the app.');
    const { pathname } = new URL(req.url ?? '/', 'http://remote');
    const page = Object.hasOwn(PAGES, pathname) ? PAGES[pathname] : null;
    if (page && req.method === 'GET') {
      res.writeHead(200, { ...HEADERS, 'Content-Type': page.type });
      res.end(await fs.promises.readFile(path.join(this.o.pageDir, page.file)));
      return;
    }
    if (pathname === '/pair' && req.method === 'POST') { reply(res, 200, { key: this.join(await body(req), req.headers['user-agent'] ?? '') }); return; }

    if (!this.known(req.headers.authorization)) throw refuse(401, 'This phone is not paired.');
    if (pathname === '/command' && req.method === 'POST') {
      const { command } = await body(req) as { command?: RemoteCommand };
      if (!command || !REMOTE_COMMANDS.includes(command)) throw refuse(400, 'Unknown command.');
      if (!this.state?.can.includes(command)) throw refuse(409, 'That does nothing right now.');
      this.o.command(command);
      reply(res, 200, {});
    } else if (pathname === '/state' && req.method === 'GET') reply(res, 200, { ride: this.state });
    else throw refuse(404, 'Not found.');
  }

  private get state(): RemoteState | null {
    return this.latest && Date.now() - this.latest.at < STATE_MS ? this.latest.state : null;
  }

  private known(header = ''): boolean {
    const mine = Buffer.from(hash(header.replace(/^Bearer /, '')));
    return this.saved.phones.some((p) => {
      const theirs = Buffer.from(p.hash);
      return theirs.length === mine.length && timingSafeEqual(theirs, mine);
    });
  }

  private join(asked: unknown, agent: string): string {
    const { pairing } = this;
    if (!pairing || Date.now() > pairing.until) throw refuse(403, 'Press “Pair a phone” in the app first.');
    if ((asked as { code?: unknown }).code !== pairing.code) {
      if (--pairing.tries <= 0) this.pair(false);
      throw refuse(403, pairing.tries > 0 ? 'That is not the number in the app.' : 'Too many tries. Press “Pair a phone” in the app again.');
    }
    const key = randomBytes(32).toString('base64url');
    const name = /iPad/.test(agent) ? 'iPad' : /iPhone/.test(agent) ? 'iPhone' : /Android/.test(agent) ? 'Android phone' : 'Other device';
    this.saved.phones = [...this.saved.phones, { id: randomUUID(), name, hash: hash(key) }].slice(-MAX_PHONES);
    this.save();
    this.pair(false);
    return key;
  }
}

const HEADERS = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const refuse = (status: number, message: string) => Object.assign(new Error(message), { status });

function reply(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

async function body(req: http.IncomingMessage): Promise<object> {
  // Other websites cannot send this type here without asking first, and they are never told yes.
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw refuse(415, 'Not understood.');
  let text = '';
  for await (const part of req) {
    text += part;
    if (text.length > MAX_BODY) throw refuse(413, 'Too long.');
  }
  try {
    const v = JSON.parse(text) as unknown;
    if (v && typeof v === 'object') return v;
  } catch { /* refused below */ }
  throw refuse(400, 'Not understood.');
}
