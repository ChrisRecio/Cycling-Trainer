import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppWindowOptions } from '../src/main/window';

const electron = vi.hoisted(() => ({
  answer: 0, asked: 0, box: '', files: { canceled: false, filePaths: ['a.gpx'] }, listeners: new Map<string, (e: object, v: unknown) => void>(), made: [] as unknown[],
}));

class Page extends EventEmitter {
  sent: [string, unknown][] = [];
  reloads = 0;
  permission: ((page: null, name: string, answer: (yes: boolean) => void) => void) | null = null;
  readonly mainFrame = {};
  readonly session = { setPermissionRequestHandler: (fn: Page['permission']) => { this.permission = fn; } };
  ran: string[] = [];
  finishRun: () => void = () => {};
  setWindowOpenHandler(fn: () => object): void { expect(fn()).toEqual({ action: 'deny' }); }
  send(channel: string, v: unknown): void { this.sent.push([channel, v]); }
  reload(): void { this.reloads++; }
  executeJavaScript(code: string): Promise<void> { this.ran.push(code); return new Promise((r) => { this.finishRun = r; }); }
}
class FakeWindow extends EventEmitter {
  readonly webContents = new Page();
  full = false;
  maximized = false;
  gone = false;
  constructor() { super(); electron.made.push(this); }
  maximize(): void { this.maximized = true; }
  show(): void {}
  restore(): void {}
  focus(): void { this.emit('focused'); }
  isDestroyed(): boolean { return this.gone; }
  isFullScreen(): boolean { return this.full; }
  setFullScreen(on: boolean): void { this.full = on; }
  async loadFile(): Promise<void> {}
  destroy(): void { this.gone = true; this.emit('closed'); }
  close(): void {
    let stopped = false;
    this.emit('close', { preventDefault: () => { stopped = true; } });
    if (!stopped) this.destroy();
  }
}
vi.mock('electron', () => ({
  BrowserWindow: FakeWindow,
  dialog: {
    showMessageBox: async () => { electron.asked++; return { response: electron.answer }; },
    showErrorBox: (title: string) => { electron.box = title; },
    showOpenDialog: async () => electron.files,
  },
  ipcMain: { removeAllListeners: () => {}, on: (name: string, fn: (e: object, v: unknown) => void) => electron.listeners.set(name, fn) },
}));
const { AppWindow } = await import('../src/main/window');

let guard: { riding: boolean; over: ReturnType<typeof vi.fn>; recover: ReturnType<typeof vi.fn> };
let recovered: ReturnType<typeof vi.fn>;
let window: InstanceType<typeof AppWindow>;
let win: FakeWindow;
let page: Page;
beforeEach(() => {
  guard = { riding: false, over: vi.fn(() => { guard.riding = false; }), recover: vi.fn() };
  recovered = vi.fn();
  Object.assign(electron, { answer: 0, asked: 0, box: '' });
  window = new AppWindow({ guard, testing: false, onRecovered: recovered } as unknown as AppWindowOptions);
  win = electron.made.at(-1) as FakeWindow;
  page = win.webContents;
});
afterEach(() => vi.useRealTimers());
const settled = () => new Promise((r) => { setImmediate(r); });

describe('the window', () => {
  it('stays on the app\'s own page, without a browser\'s permissions', () => {
    const go = { preventDefault: vi.fn() };
    page.emit('will-navigate', go);
    expect(go.preventDefault).toHaveBeenCalled();
    const asked = (name: string) => { const answer = vi.fn(); page.permission!(null, name, answer); return answer.mock.calls[0][0] as boolean; };
    for (const name of ['media', 'geolocation', 'notifications', 'clipboard-read', 'display-capture']) expect(asked(name), name).toBe(false);
  });

  it('knows its own page from any other', () => {
    expect(window.owns({ sender: page, senderFrame: page.mainFrame } as never)).toBe(true);
    expect(window.owns({ sender: page, senderFrame: {} } as never)).toBe(false);
    expect(window.owns({ sender: new Page(), senderFrame: page.mainFrame } as never)).toBe(false);
  });

  it('opens large, comes forward and fills the screen with F11', () => {
    win.emit('ready-to-show');
    expect(win.maximized).toBe(true);
    const press = (key: string) => page.emit('before-input-event', { preventDefault: () => {} }, { type: 'keyDown', key });
    press('F11');
    expect(win.full).toBe(true);
    press('a');
    expect(win.full).toBe(true);
    const front = vi.fn();
    win.on('focused', front);
    window.focus();
    expect(front).toHaveBeenCalled();
  });

  it('lets the rider pick files', async () => {
    expect(await window.pickFiles('Import', 'GPX', ['gpx'])).toEqual(['a.gpx']);
    electron.files = { canceled: true, filePaths: ['a.gpx'] };
    expect(await window.pickFiles('Import', 'GPX', ['gpx'], true)).toEqual([]);
    win.close();
    expect(await window.pickFiles('Import', 'GPX', ['gpx'])).toEqual([]);
    window.send('late');
    expect(page.sent).toEqual([]);
  });
});

describe('closing', () => {
  it('needs no question without a ride', () => {
    win.close();
    expect(win.gone).toBe(true);
    expect(electron.asked).toBe(0);
  });

  it('asks during a ride, and goes on when the rider wants to', async () => {
    guard.riding = true;
    electron.answer = 1;
    win.close();
    win.close(); // pressed twice, asked once
    await settled();
    expect(electron.asked).toBe(1);
    expect(win.gone).toBe(false);
    expect(page.sent).toEqual([]);
  });

  it('waits for the ride to be saved', async () => {
    guard.riding = true;
    win.close();
    await settled();
    expect(page.sent).toEqual([['end-ride', undefined]]);
    guard.riding = false;
    window.rideEnded();
    await settled();
    expect(win.gone).toBe(true);
  });

  it('saves the ride from its log when the screen does not answer', async () => {
    vi.useFakeTimers();
    guard.riding = true;
    win.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(guard.recover).toHaveBeenCalled();
    expect(recovered).toHaveBeenCalled();
    expect(win.gone).toBe(true);
  });
});

describe('a screen that crashes', () => {
  it('comes back, unless it keeps crashing', () => {
    const crash = (reason = 'crashed') => page.emit('render-process-gone', {}, { reason });
    crash('clean-exit');
    expect(page.reloads).toBe(0);
    for (let i = 0; i < 4; i++) crash();
    expect(page.reloads).toBe(3);
    expect(guard.recover).toHaveBeenCalledTimes(4);
    expect(electron.box).toContain('keeps stopping');
  });
});

describe('choosing a Bluetooth device', () => {
  const flux = { deviceId: 'new-id', deviceName: 'Flux' };
  const other = { deviceId: 'x', deviceName: 'Strap' };
  const found = (...devices: object[]) => { const pick = vi.fn(); page.emit('select-bluetooth-device', { preventDefault: () => {} }, devices, pick); return pick; };
  const click = (id: unknown, from: object = page) => electron.listeners.get('ble-pick')!({ sender: from }, id);

  it('shows what is found and takes the one that is clicked', () => {
    const pick = found(other, flux);
    expect(page.sent).toEqual([['ble-found', [{ id: 'x', name: 'Strap' }, { id: 'new-id', name: 'Flux' }]]]);
    click('new-id', {});
    click(7);
    expect(pick).not.toHaveBeenCalled();
    click('new-id');
    click('x');
    expect(pick.mock.calls).toEqual([['new-id']]);
  });

  it('finds a device used before by its id, or by its name', async () => {
    const back = window.reconnectBle('trainer', 'old-id', 'Flux');
    expect(page.ran).toEqual(['window.reconnectBle("trainer")']);
    expect(found(other)).not.toHaveBeenCalled();
    expect(found(other, flux)).toHaveBeenCalledWith('new-id');
    page.finishRun();
    await back;
    found(other);
    expect(page.sent).toHaveLength(1);
  });

  it('gives up after a while', async () => {
    vi.useFakeTimers();
    const back = window.reconnectBle('heartRate', 'gone', 'Gone');
    const pick = found(other);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pick).toHaveBeenCalledWith('');
    page.finishRun();
    await back;
  });
});
