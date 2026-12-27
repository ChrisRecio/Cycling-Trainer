import type { Api } from './api';

/** What the screens may ask of the desktop side and get an answer to. Both sides are built from this list. */
export const CALLS = [
  'settings', 'saveSettings',
  'courses', 'importGpx', 'mapTile', 'findPlace', 'mapRoute', 'drawCourse', 'deleteCourse',
  'workouts', 'saveWorkout', 'deleteWorkout', 'importWorkouts', 'plan', 'savePlan',
  'rides', 'ride', 'deleteRide', 'beginRide', 'logRide', 'endRide', 'recovered', 'recoveredSeen',
  'showFit', 'savePhoto', 'showPhotos', 'saveClip', 'showClips',
  'updateStatus', 'checkForUpdate', 'setUpdateKey', 'installUpdate',
  'garminStatus', 'garminSignIn', 'garminSignOut', 'garminAuto', 'garminSend', 'garminSendWaiting',
  'remoteStatus', 'remoteSet', 'remotePair', 'remoteForget',
  'antScan', 'antConnect', 'antStop', 'calibrateAnt', 'bleReconnect',
] as const satisfies readonly (keyof Api)[];

export type Call = (typeof CALLS)[number];
