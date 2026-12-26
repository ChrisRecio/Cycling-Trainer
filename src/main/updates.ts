import { app, safeStorage } from 'electron';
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
  private readonly keyFile: string;
  private busy = false;

  constructor(dataDir: string, private readonly tell: (s: UpdateStatus) => void) {
    this.keyFile = path.join(dataDir, 'update-key');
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

  private key(): string | null {
    try { return safeStorage.decryptString(fs.readFileSync(this.keyFile)) || null; } catch { return null; }
  }

  async setKey(key: string): Promise<void> {
    const clean = key.trim();
    if (!clean) fs.rmSync(this.keyFile, { force: true });
    else {
      if (!/^(github_pat_|ghp_)\w{20,}$/.test(clean)) throw new Error('That does not look like a GitHub key. It starts with github_pat_.');
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows cannot protect the key on this PC, so it was not saved.');
      fs.writeFileSync(this.keyFile, safeStorage.encryptString(clean));
    }
    await this.check();
  }

  async check(): Promise<void> {
    if (!this.enabled || this.busy || this.status.state === 'ready') return;
    this.busy = true;
    const token = this.key();
    this.set({ state: 'checking' });
    try {
      autoUpdater.setFeedURL(TEST_FEED ? { provider: 'generic', url: TEST_FEED }
        : { provider: 'github', ...REPO, ...(token && { private: true, token }) });
      const found = await autoUpdater.checkForUpdates();
      if (!found?.isUpdateAvailable) this.set({ state: 'latest' });
      else {
        const { version } = found.updateInfo;
        this.set({ state: 'downloading', version });
        await autoUpdater.downloadUpdate();
        this.set({ state: 'ready', version });
      }
    } catch (e) {
      this.set(explain(e as Error & { statusCode?: number }, !!token));
    }
    this.busy = false;
  }

  install(): void {
    if (this.status.state === 'ready') autoUpdater.quitAndInstall(true, true);
  }
}

/** GitHub answers "not found" for a private repository, whoever asks without the right key. */
function explain(e: Error & { statusCode?: number }, hasKey: boolean): UpdateStatus {
  const code = e.statusCode ?? Number(/\b(401|403|404)\b/.exec(e.message)?.[1]);
  if ([401, 403, 404].includes(code)) {
    return hasKey ? { state: 'error', message: 'GitHub did not accept the update key. It may have expired.' } : { state: 'needsKey' };
  }
  return { state: 'error', message: 'Could not look for updates. Check your internet connection.' };
}
