import type { Api, SavedDevice } from '../shared/api';
import { botBike } from '../shared/bikes';
import { DevicesPage } from './pages/devicesPage';
import { HistoryPage } from './pages/historyPage';
import { RidePage } from './pages/ridePage';
import { Riding } from './pages/riding';
import { SettingsPage } from './pages/settingsPage';
import { Shell } from './pages/shell';
import { h } from './ui/dom';
import { startGarmin } from './ui/garmin';
import { startRemote } from './ui/remote';
import { onVoices } from './ui/voice';
import { loadAhead } from './world/loading';

declare global { interface Window { api: Api; reconnectBle: (kind: SavedDevice['kind']) => Promise<void> } }

const root = document.getElementById('app')!;

/** Redraws when something about the devices really changed, so a slider being dragged is not replaced under the pointer. */
function watchDevices(shell: Shell): void {
  const { devices, workouts } = shell;
  let last = '';
  devices.onChange = () => {
    const now = JSON.stringify([devices.link, devices.antState, devices.found, devices.uncalibrated]);
    if (now === last) return;
    last = now;
    // The builder holds half-typed values, so only the connection buttons above it are renewed.
    if (shell.tab === 'workouts' && workouts.editing) shell.renewLinks();
    else shell.refresh();
  };
  window.reconnectBle = async (kind) => { await devices.connectBle(kind, () => devices.saved(kind)?.id ?? ''); };
}

async function watchUpdates(shell: Shell): Promise<void> {
  window.api.onUpdate((s) => {
    shell.update = s;
    if (shell.tab === 'settings') shell.refresh();
    else shell.renewLinks();
  });
  shell.update = await window.api.updateStatus();
}

async function main(): Promise<void> {
  const asked = window.api.settings();
  // Asked for now, so that they are read while the rest starts.
  const [courseFiles, pastRides] = [window.api.courses(), window.api.rides()];
  const shell = new Shell(root, await asked);
  const riding = new Riding(shell);
  const devicesPage = new DevicesPage(shell);
  shell.open(riding, { ride: new RidePage(shell), devices: devicesPage, history: new HistoryPage(shell),
    settings: new SettingsPage(shell) });
  watchDevices(shell);
  window.api.onEndRide(() => riding.screen?.end());
  window.api.onRemote((c) => riding.screen?.remote(c));
  await watchUpdates(shell);
  await startGarmin();
  await startRemote();
  window.api.onBleFound((list) => devicesPage.heard(list));
  onVoices(() => { if (shell.tab === 'settings') shell.refresh(); });
  await shell.loadCourses(courseFiles);
  await shell.workouts.load();
  await shell.loadRides(pastRides);
  const { settings } = shell;
  shell.choice.select(shell.courses.find((c) => c.file.id === settings.courseId) ?? shell.firstCourse);
  window.addEventListener('resize', () => { if (shell.tab === 'ride' || shell.tab === 'workouts') shell.refresh(); });
  shell.render();
  const cutOff = await window.api.recovered();
  if (cutOff) riding.offerToContinue(cutOff);
  loadAhead([settings.bike, ...Array.from({ length: settings.bots }, (_, i) => botBike(i).bike)]);
  await shell.devices.connectAnt();
}

main().catch((e: Error) => {
  root.replaceChildren(h('main', { class: 'loading', role: 'alert' },
    h('p', {}, `Cycling Trainer could not start: ${e.message.replace(/\.?$/, '.')} Your rides are safe on this PC. Close the app and start it again.`)));
});
