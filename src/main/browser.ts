import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';

/** Edge comes with Windows; Chrome works the same way. */
export function findBrowser(): string | null {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter((r) => r !== undefined);
  return ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']
    .flatMap((exe) => roots.map((r) => path.join(r, exe))).find((p) => fs.existsSync(p)) ?? null;
}

interface Reply { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: { targetId?: string } }

/**
 * One window of the PC's own browser, with a profile that belongs to this app. The app talks to it over
 * a private pipe (the Chrome DevTools Protocol), and the browser shows that it is being automated.
 */
export class BrowserWindowOutside extends EventEmitter<{ closed: [] }> {
  private next = 1;
  private readonly waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>();
  private target = '';
  private page = '';
  private over = false;
  private readonly exited: Promise<void>;

  private constructor(private readonly child: ChildProcess) {
    super();
    this.exited = new Promise((done) => {
      const end = () => { this.end(); done(); };
      child.once('exit', end);
      child.once('error', end);
    });
    let text = '';
    const incoming = child.stdio[4] as Readable;
    incoming.setEncoding('utf8');
    incoming.on('data', (chunk: string) => {
      const parts = (text + chunk).split('\0');
      text = parts.pop()!;
      for (const p of parts) this.receive(JSON.parse(p) as Reply);
    });
    // The browser may go away at any moment; `exit` reports that.
    incoming.on('error', () => {});
    child.stdio[3]!.on('error', () => {});
  }

  static async open(exe: string, profile: string, url: string, minimized: boolean): Promise<BrowserWindowOutside> {
    const child = spawn(exe, [
      `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-automation', '--no-startup-window',
      '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-sync', '--disable-extensions',
      ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []), // automated checks only
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const b = new BrowserWindowOutside(child);
    try {
      await b.call('Target.setDiscoverTargets', { discover: true });
      const window = { url, newWindow: true, background: minimized,
        ...(minimized ? { windowState: 'minimized' } : { width: 560, height: 800 }) };
      b.target = (await b.call('Target.createTarget', window) as { targetId: string }).targetId;
      b.page = (await b.call('Target.attachToTarget', { targetId: b.target, flatten: true }) as { sessionId: string }).sessionId;
      return b;
    } catch (e) {
      await b.close();
      throw e;
    }
  }

  private receive(m: Reply): void {
    if (m.method === 'Target.targetDestroyed' && m.params?.targetId === this.target) this.end();
    const w = m.id === undefined ? undefined : this.waiting.get(m.id);
    if (!w) return;
    this.waiting.delete(m.id!);
    if (m.error) w.fail(new Error(m.error.message)); else w.done(m.result);
  }

  private end(): void {
    if (this.over) return;
    this.over = true;
    for (const w of this.waiting.values()) w.fail(new Error('The browser was closed.'));
    this.waiting.clear();
    this.emit('closed');
  }

  private call(method: string, params: object, sessionId?: string): Promise<unknown> {
    if (this.over) return Promise.reject(new Error('The browser was closed.'));
    const id = this.next++;
    return new Promise((done, fail) => {
      this.waiting.set(id, { done, fail });
      (this.child.stdio[3] as Writable).write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });
  }

  /** Runs code in the page and returns its value. Fails while the page is changing. */
  async run<T>(code: string): Promise<T> {
    const r = await this.call('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true }, this.page) as
      { result: { value: T }; exceptionDetails?: { text: string } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }

  get isClosed(): boolean { return this.over; }

  /** Lets the browser store its cookies, then makes sure it is gone. */
  async close(): Promise<void> {
    // Ask even when only its window is gone, because the program may still be running.
    (this.child.stdio[3] as Writable).write(`${JSON.stringify({ id: this.next++, method: 'Browser.close' })}\0`);
    const kill = setTimeout(() => this.child.kill(), 5000);
    await this.exited;
    clearTimeout(kill);
  }
}
