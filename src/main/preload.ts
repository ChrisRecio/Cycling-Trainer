import { contextBridge, ipcRenderer } from 'electron';
import type { Api } from '../shared/api';

const call = (name: string) => (...args: unknown[]) => ipcRenderer.invoke(name, ...args);

const api = {
  setGrade: (percent: number) => ipcRenderer.send('setGrade', percent),
  onAnt: (fn: Parameters<Api['onAnt']>[0]) => { ipcRenderer.on('ant', (_e, v) => fn(v)); },
  onBleFound: (fn: Parameters<Api['onBleFound']>[0]) => { ipcRenderer.on('ble-found', (_e, v) => fn(v)); },
  pickBle: (id: string) => ipcRenderer.send('ble-pick', id),
  version: __APP_VERSION__,
  ...Object.fromEntries([
    'settings', 'saveSettings', 'courses', 'importGpx', 'deleteCourse', 'rides', 'ride', 'deleteRide',
    'beginRide', 'logRide', 'endRide', 'showFit', 'antScan', 'antConnect', 'antStop',
  ].map((name) => [name, call(name)])),
};

contextBridge.exposeInMainWorld('api', api);

declare const __APP_VERSION__: string;
