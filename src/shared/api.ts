import type { BikeId } from './bikes';
import type { CourseFile } from './course';
import type { TrainerData, TrainerLoad } from './fec';
import type { Ride, RideHeader, RideSamples, RideSummary } from './rides';
import type { SegmentEffort } from './segments';
import type { RideStats } from './training';
import type { Workout } from './workout';

export interface SavedDevice { kind: 'trainer' | 'heartRate'; via: 'ant' | 'ble'; id: string; name: string }

export interface Settings {
  riderKg: number;
  bikeKg: number;
  ftp: number;
  units: 'metric' | 'imperial';
  /** Share of the real gradient sent to the trainer, 0 to 1. Your speed always uses the real gradient. */
  trainerFeel: number;
  bots: number;
  sound: boolean;
  graphics: 'full' | 'light';
  /** The look of your own bike in the ride. */
  bike: BikeId;
  bikeColor: string;
  devices: SavedDevice[];
  /** The rider has checked weight and FTP, which start out as guesses. */
  profileSet: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  riderKg: 75, bikeKg: 9, ftp: 200, units: 'metric', trainerFeel: 1, bots: 14, sound: true, graphics: 'full', bike: 'triathlon', bikeColor: '#1d5f7a', devices: [], profileSet: false,
};

export type AntEvent =
  | { type: 'found'; device: SavedDevice }
  | { type: 'data'; data: TrainerData }
  | { type: 'signal'; kind: SavedDevice['kind']; live: boolean }
  | { type: 'status'; state: 'off' | 'scanning' | 'connected' | 'error'; message?: string };

export type UpdateStatus =
  | { state: 'off' | 'checking' | 'latest' | 'needsKey' }
  | { state: 'downloading' | 'ready'; version: string }
  | { state: 'error'; message: string };

/** What became of a finished ride. The ride itself is safe even when its FIT file could not be written. */
export interface SavedRide { fitPath: string | null; fitError?: string }

export type RideWithEfforts = RideSummary & { efforts: SegmentEffort[]; kilojoules: number; stats: RideStats };

/** Everything the screens may ask of the desktop side. */
export interface Api {
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
  courses(): Promise<CourseFile[]>;
  importGpx(): Promise<{ course?: CourseFile; error?: string }>;
  deleteCourse(id: string): Promise<void>;
  /** The rider's own workouts; the built-in ones are part of the app. */
  workouts(): Promise<Workout[]>;
  saveWorkout(w: Workout): Promise<Workout>;
  deleteWorkout(id: string): Promise<void>;
  rides(): Promise<RideWithEfforts[]>;
  ride(id: string): Promise<Ride | null>;
  deleteRide(id: string): Promise<void>;
  /** Starts the crash-safe log for a ride. */
  beginRide(header: RideHeader): Promise<void>;
  logRide(rows: RideSamples, efforts: SegmentEffort[]): Promise<void>;
  /** Saves the finished ride and its FIT file; null when it was too short to keep. */
  endRide(ride: Ride): Promise<SavedRide | null>;
  /** The ride that was cut off last time and has since been saved. Answers once. */
  recovered(): Promise<Ride | null>;
  /** The window is closing and the rider chose to end the ride. */
  onEndRide(fn: () => void): void;
  updateStatus(): Promise<UpdateStatus>;
  onUpdate(fn: (s: UpdateStatus) => void): void;
  checkForUpdate(): Promise<void>;
  /** Stores a GitHub key that can read the private repository, then checks again. Empty removes it. */
  setUpdateKey(key: string): Promise<void>;
  installUpdate(): Promise<void>;
  showFit(rideId: string): Promise<boolean>;
  antScan(): Promise<void>;
  antConnect(): Promise<void>;
  antStop(): Promise<void>;
  setLoad(load: TrainerLoad): void;
  onAnt(fn: (e: AntEvent) => void): void;
  /** Bluetooth devices seen while a search is open. */
  onBleFound(fn: (devices: { id: string; name: string }[]) => void): void;
  pickBle(id: string): void;
  version: string;
}
