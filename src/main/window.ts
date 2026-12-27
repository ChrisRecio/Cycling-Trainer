import { BrowserWindow, dialog } from 'electron';
import path from 'node:path';
import type { DeviceKind } from '../shared/api';
import { BlePicker } from './blePicker';
import type { RideGuard } from './rideGuard';

const ANSWER_MS = 10_000;
const CRASHES_MAX = 3; // in a minute

export interface AppWindowOptions {
  guard: RideGuard;
  testing: boolean;
  /** A ride that was cut off is safe on disk. */
  onRecovered: () => void;
}

/** The app's one window. It never closes in the middle of a ride without asking, and comes back after a crash. */
export class AppWindow {
  private win: BrowserWindow | null;
  private readonly ble: BlePicker;
  private crashes: number[] = [];
  private asking = false;
  private closing = false;

  constructor(private readonly o: AppWindowOptions) {
    const win = this.win = new BrowserWindow({
      width: 1440, height: 860, minWidth: 1024, minHeight: 640, show: false,
      backgroundColor: '#10201d', title: 'Cycling Trainer',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
        backgroundThrottling: false, // keep riding while another window is in front
      },
    });
    this.ble = new BlePicker(win.webContents);
    win.once('ready-to-show', () => { if (!o.testing) win.maximize(); win.show(); });
    win.on('close', (e) => {
      if (!o.guard.riding) return;
      e.preventDefault();
      void this.askToClose();
    });
    win.on('closed', () => { this.win = null; });
    this.stayHome(win);
    this.watchCrashes(win);
    this.fullScreenKey(win);
    void win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  }

  /** The app's own pages are all it shows, and they need none of the permissions a browser can give. */
  private stayHome({ webContents }: BrowserWindow): void {
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    webContents.on('will-navigate', (e) => e.preventDefault());
    // Bluetooth has no name of its own here, so what has none is let through. The rider picks the device either way.
    webContents.session.setPermissionRequestHandler((_page, permission, answer) => answer(permission === 'unknown'));
  }

  private watchCrashes(win: BrowserWindow): void {
    win.webContents.on('render-process-gone', (_e, { reason }) => {
      if (reason === 'clean-exit' || !this.win) return;
      this.o.guard.over();
      this.o.guard.recover();
      // Start the screens again, unless they keep failing.
      this.crashes = [...this.crashes.filter((t) => t > Date.now() - 60_000), Date.now()];
      if (this.crashes.length <= CRASHES_MAX) win.webContents.reload();
      else dialog.showErrorBox('Cycling Trainer keeps stopping', 'Your ride is saved. Close the app and start it again.');
    });
  }

  private fullScreenKey(win: BrowserWindow): void {
    win.webContents.on('before-input-event', (e, key) => {
      if (key.type !== 'keyDown' || key.key !== 'F11') return;
      e.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    });
  }

  private async askToClose(): Promise<void> {
    if (this.asking || !this.win) return;
    this.asking = true;
    const { response } = await dialog.showMessageBox(this.win, {
      type: 'question', message: 'End your ride and close?', detail: 'The ride is saved up to this point.',
      buttons: ['End and save', 'Keep riding'], defaultId: 1, cancelId: 1, noLink: true,
    });
    this.asking = false;
    if (response !== 0 || !this.win) return;
    if (!this.o.guard.riding) { this.win.close(); return; }
    this.closing = true;
    this.send('end-ride');
    // A screen still busy drawing may not answer in time. The log on disk has all but the last few seconds.
    setTimeout(() => {
      if (!this.win) return;
      this.o.guard.over();
      this.o.guard.recover();
      this.o.onRecovered();
      this.win.destroy();
    }, ANSWER_MS);
  }

  /** The ride has ended, so a window that waited for it can go. */
  rideEnded(): void { if (this.closing) setImmediate(() => this.win?.close()); }

  send(channel: string, value?: unknown): void {
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(channel, value);
  }

  /** Whether a request comes from the app's own page, and not from another window or a frame inside it. */
  owns(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
    return !!this.win && e.sender === this.win.webContents && e.senderFrame === this.win.webContents.mainFrame;
  }

  onceLoaded(act: () => void): void { this.win?.webContents.once('did-finish-load', act); }
  focus(): void { this.win?.restore(); this.win?.focus(); }
  reconnectBle(kind: DeviceKind, id: string, name: string): Promise<void> { return this.ble.reconnect(kind, id, name); }

  /** The files the rider picks, or none. */
  async pickFiles(title: string, name: string, extensions: string[], many = false): Promise<string[]> {
    if (!this.win) return [];
    const r = await dialog.showOpenDialog(this.win, {
      title, properties: many ? ['openFile', 'multiSelections'] : ['openFile'], filters: [{ name, extensions }],
    });
    return r.canceled ? [] : r.filePaths;
  }
}
