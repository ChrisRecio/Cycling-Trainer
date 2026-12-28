import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateStatus } from '../shared/api';

const REPO = { owner: 'ChrisRecio', repo: 'Cycling-Trainer' };
/** Automated checks update from a folder on the same machine. */
const TEST_FEED = process.env.CYCLING_TRAINER_TEST_DIR ? process.env.CYCLING_TRAINER_TEST_FEED : undefined;

/** Finds and downloads new versions from the GitHub releases. Installs only when asked to. */
export class Updates {
  status: UpdateStatus = { state: 'off' };
  private busy = false;

  constructor(dataDir: string, private readonly tell: (s: UpdateStatus) => void) {
    // Versions up to 0.21 kept a GitHub key here, from when the downloads were private.
    fs.rmSync(path.join(dataDir, 'update-key'), { force: true });
    if (!this.enabled) return;
    autoUpdater.logger = null;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false; // a rider may close the app in a hurry
    autoUpdater.disableDifferentialDownload = true;
    autoUpdater.on('error', () => {}); // each call below reports its own failure
  }

  /** Only an installed copy can replace itself, and automated checks must not reach the internet. */
  private get enabled(): boolean {
    return app.isPackaged && process.platform === 'win32' && (!process.env.CYCLING_TRAINER_TEST_DIR || !!TEST_FEED);
  }

  private set(s: UpdateStatus): void { this.status = s; this.tell(s); }

  async check(): Promise<void> {
    if (!this.enabled || this.busy || this.status.state === 'ready') return;
    this.busy = true;
    this.set({ state: 'checking' });
    try {
      autoUpdater.setFeedURL(TEST_FEED ? { provider: 'generic', url: TEST_FEED } : { provider: 'github', ...REPO });
      const found = await autoUpdater.checkForUpdates();
      if (!found?.isUpdateAvailable) this.set({ state: 'latest' });
      else {
        const { version } = found.updateInfo;
        this.set({ state: 'downloading', version });
        await autoUpdater.downloadUpdate();
        this.set({ state: 'ready', version });
      }
    } catch {
      this.set({ state: 'error', message: 'Could not look for updates. Check your internet connection, or try again later.' });
    }
    this.busy = false;
  }

  install(): void {
    if (this.status.state === 'ready') autoUpdater.quitAndInstall(true, true);
  }
}
