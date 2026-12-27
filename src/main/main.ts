import { app, Menu } from 'electron';
import path from 'node:path';
import { AntLink } from './ant/link';
import { openStick } from './ant/usb';
import { Garmin } from './garmin';
import { listen, type Desktop } from './ipc';
import { Maps } from './maps';
import { Remote } from './remote';
import { RideGuard } from './rideGuard';
import { Store } from './store';
import { Updates } from './updates';
import { AppWindow } from './window';

const TEST_DIR = process.env.CYCLING_TRAINER_TEST_DIR; // keeps automated tests away from real rides
if (TEST_DIR) app.setPath('userData', path.join(TEST_DIR, 'data'));
if (!app.requestSingleInstanceLock()) app.quit();

function openStore(): Store {
  const mine = (system: 'documents' | 'pictures' | 'videos', test: string) =>
    (TEST_DIR ? path.join(TEST_DIR, test) : path.join(app.getPath(system), 'Cycling Trainer'));
  return new Store(app.getPath('userData'), path.join(app.getAppPath(), 'courses'),
    mine('documents', 'fit'), mine('pictures', 'photos'), mine('videos', 'clips'), app.getVersion());
}

/** Puts the parts together. The window comes last, because its page starts asking at once. */
function start(): Desktop {
  const dataDir = app.getPath('userData');
  const store = openStore();
  const guard = new RideGuard(store);
  guard.recover();
  let window: AppWindow | null = null;
  const tell = (channel: string) => (value: unknown) => window?.send(channel, value);
  const garmin = new Garmin(dataDir, store, tell('garmin'));
  const parts = {
    store, guard, garmin, maps: new Maps(), updates: new Updates(dataDir, tell('update')),
    remote: new Remote({
      dataDir, pageDir: path.join(__dirname, 'remote'), local: !!TEST_DIR, tell: tell('remote-status'), command: tell('remote'),
    }),
    ant: new AntLink(openStick, () => store.settings(), tell('ant')),
  };
  window = new AppWindow({
    guard, testing: !!TEST_DIR,
    onRecovered: () => { if (guard.recovered) garmin.finished(guard.recovered.ride); }, // it goes out at the next start
  });
  return { ...parts, window };
}

void app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const desktop = start();
  listen(desktop);
  const { window, garmin, remote, ant, updates } = desktop;
  void remote.start();
  void updates.check();
  window.onceLoaded(() => garmin.sendWaiting()); // the rider's own screen comes first
  app.on('second-instance', () => window.focus());
  app.on('window-all-closed', () => {
    void Promise.allSettled([ant.mode('off'), garmin.close(), remote.close()]).then(() => app.quit());
  });
});
