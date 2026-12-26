import type { BikeId } from './bikes';
import { CDA, CRR } from './physics';
import type { CourseFile } from './course';
import type { TrainerData, TrainerLoad } from './fec';
import type { EffortStats, Ride, RideHeader, RideSamples, RideSummary } from './rides';
import type { SegmentEffort } from './segments';
import type { PlanProgress } from './plans';
import type { Volumes } from './sounds';
import type { WeatherChoice } from './weather';
import type { Workout } from './workout';

export interface SavedDevice { kind: 'trainer' | 'heartRate'; via: 'ant' | 'ble'; id: string; name: string }

export interface Settings {
  riderKg: number;
  bikeKg: number;
  /** Air drag area in m². */
  cda: number;
  /** Rolling resistance coefficient. */
  crr: number;
  /** Shelter behind simulated riders makes you faster. */
  drafting: boolean;
  ftp: number;
  units: 'metric' | 'imperial';
  /** Share of the real gradient sent to the trainer, 0 to 1. Your speed always uses the real gradient. */
  trainerFeel: number;
  bots: number;
  /** Pace partners' W/kg; 0 for none. */
  paceWkg: number;
  /** Chimes for segments and workout steps. */
  sound: boolean;
  /** Loudness of each kind of ride sound, 0 to 1. */
  volumes: Volumes;
  graphics: 'full' | 'light';
  weather: WeatherChoice;
  /** The look of your own bike in the ride. */
  bike: BikeId;
  bikeColor: string;
  devices: SavedDevice[];
}

export const DEFAULT_SETTINGS: Settings = {
  riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR, drafting: false, ftp: 200, units: 'metric', trainerFeel: 1, bots: 14, paceWkg: 0, sound: true, volumes: { road: 0.6, bike: 0.6, riders: 0.6, nature: 0.6 }, graphics: 'full', weather: 'day', bike: 'triathlon', bikeColor: '#1d5f7a', devices: [],
};

export type AntEvent =
  | { type: 'found'; device: SavedDevice }
  | { type: 'data'; data: TrainerData }
  | { type: 'signal'; kind: SavedDevice['kind']; live: boolean }
  | { type: 'status'; state: 'off' | 'scanning' | 'connected' | 'error'; message?: string };

export type RideWithEfforts = RideSummary & { efforts: EffortStats[]; kilojoules: number };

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
  /** Asks for Zwift workout files. One bad file does not stop the others. */
  importWorkouts(): Promise<{ added: Workout[]; errors: string[] }>;
  /** The training plan being followed, if any. */
  plan(): Promise<PlanProgress | null>;
  savePlan(p: PlanProgress | null): Promise<PlanProgress | null>;
  rides(): Promise<RideWithEfforts[]>;
  ride(id: string): Promise<Ride | null>;
  deleteRide(id: string): Promise<void>;
  /** Starts the crash-safe log for a ride. */
  beginRide(header: RideHeader): Promise<void>;
  logRide(rows: RideSamples, efforts: SegmentEffort[]): Promise<void>;
  /** Saves the finished ride and its FIT file; null when it was too short to keep. */
  endRide(ride: Ride): Promise<{ fitPath: string } | null>;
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
