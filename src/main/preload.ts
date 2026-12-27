import { contextBridge, ipcRenderer } from 'electron';
import type { Api } from '../shared/api';

const call = (name: string) => (...args: unknown[]) => ipcRenderer.invoke(name, ...args);

const api = {
  setLoad: (load: unknown) => ipcRenderer.send('setLoad', load),
  onAnt: (fn: Parameters<Api['onAnt']>[0]) => { ipcRenderer.on('ant', (_e, v) => fn(v)); },
  onBleFound: (fn: Parameters<Api['onBleFound']>[0]) => { ipcRenderer.on('ble-found', (_e, v) => fn(v)); },
  pickBle: (id: string) => ipcRenderer.send('ble-pick', id),
  onEndRide: (fn: () => void) => { ipcRenderer.on('end-ride', () => fn()); },
  onUpdate: (fn: Parameters<Api['onUpdate']>[0]) => { ipcRenderer.on('update', (_e, v) => fn(v)); },
  onGarmin: (fn: Parameters<Api['onGarmin']>[0]) => { ipcRenderer.on('garmin', (_e, v) => fn(v)); },
  onRemote: (fn: Parameters<Api['onRemote']>[0]) => { ipcRenderer.on('remote', (_e, v) => fn(v)); },
  onRemoteStatus: (fn: Parameters<Api['onRemoteStatus']>[0]) => { ipcRenderer.on('remote-status', (_e, v) => fn(v)); },
  remoteShow: (state: unknown) => ipcRenderer.send('remoteShow', state),
  version: __APP_VERSION__,
  ...Object.fromEntries([
    'settings', 'saveSettings', 'courses', 'importGpx', 'mapTile', 'findPlace', 'mapRoute', 'drawCourse', 'deleteCourse', 'workouts', 'saveWorkout', 'deleteWorkout', 'importWorkouts', 'plan', 'savePlan',
    'rides', 'ride', 'deleteRide',
    'beginRide', 'logRide', 'endRide', 'recovered', 'recoveredSeen', 'showFit', 'savePhoto', 'showPhotos', 'saveClip', 'showClips', 'updateStatus', 'checkForUpdate', 'setUpdateKey', 'installUpdate', 'bleReconnect',
    'garminStatus', 'garminSignIn', 'garminSignOut', 'garminAuto', 'garminSend', 'garminSendWaiting', 'remoteStatus', 'remoteSet', 'remotePair', 'remoteForget', 'antScan', 'antConnect', 'antStop', 'calibrateAnt',
  ].map((name) => [name, call(name)])),
};

contextBridge.exposeInMainWorld('api', api);

declare const __APP_VERSION__: string;
