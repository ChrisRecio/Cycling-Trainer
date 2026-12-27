import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A browser reduced to its two pipes: what it is asked arrives in `asked`, and `answer` replies. */
class FakeBrowser extends EventEmitter {
  readonly stdio: unknown[];
  readonly asked: { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }[] = [];
  readonly out = new PassThrough();
  killed = false;
  answer: (method: string) => object | null = (method) => ({ result: {
    'Target.createTarget': { targetId: 'tab' }, 'Target.attachToTarget': { sessionId: 'page' },
  }[method] ?? {} });

  constructor() {
    super();
    const incoming = new PassThrough();
    incoming.on('data', (chunk: Buffer) => {
      for (const text of chunk.toString().split('\0').filter(Boolean)) {
        const m = JSON.parse(text) as FakeBrowser['asked'][number];
        this.asked.push(m);
        if (m.method === 'Browser.close') { setImmediate(() => this.emit('exit', 0)); continue; }
        const reply = this.answer(m.method);
        if (reply) this.say({ id: m.id, ...reply });
      }
    });
    this.stdio = [null, null, null, incoming, this.out];
  }

  say(m: object): void { this.out.write(`${JSON.stringify(m)}\0`); }
  kill(): void { this.killed = true; this.emit('exit', null); }
}

const started = vi.hoisted(() => ({ next: null as unknown, args: [] as string[] }));
vi.mock('node:child_process', () => ({ spawn: (_exe: string, args: string[]) => { started.args = args; return started.next; } }));
const { BrowserWindowOutside, findBrowser } = await import('../src/main/browser');

let fake: FakeBrowser;
beforeEach(() => { started.next = fake = new FakeBrowser(); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
const open = (minimized = true) => BrowserWindowOutside.open('edge', '/profile', 'https://example.test/', minimized);

describe('the browser window for Garmin', () => {
  it('opens one page in a profile of its own, and closes it', async () => {
    const b = await open();
    expect(started.args).toContain('--user-data-dir=/profile');
    expect(fake.asked.map((m) => m.method)).toEqual(['Target.setDiscoverTargets', 'Target.createTarget', 'Target.attachToTarget']);
    expect(fake.asked[1].params).toMatchObject({ url: 'https://example.test/', windowState: 'minimized' });
    expect(b.isClosed).toBe(false);
    await b.close();
    expect(b.isClosed).toBe(true);
    expect(fake.killed).toBe(false);
  });

  it('shows the window when the rider has to sign in', async () => {
    await (await open(false)).close();
    expect(fake.asked[1].params).toMatchObject({ width: 560, height: 800 });
  });

  it('runs code in the page, and reports when that fails', async () => {
    const b = await open();
    fake.answer = () => ({ result: { result: { value: 42 } } });
    expect(await b.run('6 * 7')).toBe(42);
    expect(fake.asked.at(-1)).toMatchObject({ method: 'Runtime.evaluate', sessionId: 'page' });
    fake.answer = () => ({ result: { result: {}, exceptionDetails: { text: 'Uncaught' } } });
    await expect(b.run('x')).rejects.toThrow('Uncaught');
    fake.answer = () => ({ error: { message: 'No such session' } });
    await expect(b.run('x')).rejects.toThrow('No such session');
    await b.close();
  });

  it('puts an answer together that comes in pieces', async () => {
    const b = await open();
    fake.answer = () => null;
    const answer = b.run('1');
    await vi.waitFor(() => expect(fake.asked.at(-1)!.method).toBe('Runtime.evaluate'));
    const text = `${JSON.stringify({ id: fake.asked.at(-1)!.id, result: { result: { value: 'whole' } } })}\0`;
    fake.out.write(text.slice(0, 20));
    fake.out.write(text.slice(20));
    expect(await answer).toBe('whole');
    await b.close();
  });

  it('gives up what it waits for when the rider closes the window', async () => {
    const b = await open();
    const closed = vi.fn();
    b.on('closed', closed);
    fake.answer = () => null;
    const waiting = expect(b.run('1')).rejects.toThrow('The browser was closed.');
    fake.say({ method: 'Target.targetDestroyed', params: { targetId: 'another' } });
    fake.say({ method: 'Target.targetDestroyed', params: { targetId: 'tab' } });
    await waiting;
    expect(closed).toHaveBeenCalledOnce();
    await expect(b.run('1')).rejects.toThrow('The browser was closed.');
    await b.close();
  });

  it('leaves no browser behind when it does not start properly', async () => {
    fake.answer = () => ({ error: { message: 'No windows today' } });
    await expect(open()).rejects.toThrow('No windows today');
    expect(fake.asked.at(-1)!.method).toBe('Browser.close');
  });

  it('ends a browser that does not close by itself', async () => {
    const b = await open();
    vi.useFakeTimers();
    fake.stdio[3] = new PassThrough(); // nobody reads this one
    const closed = b.close();
    await vi.advanceTimersByTimeAsync(5000);
    await closed;
    expect(fake.killed).toBe(true);
  });

  it('finds no browser where there is none', () => {
    for (const root of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']) vi.stubEnv(root, '/nowhere');
    expect(findBrowser()).toBeNull();
  });
});
