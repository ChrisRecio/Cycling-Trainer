import type { BikeId } from './bikes';
import { CDA, CRR } from './physics';
import { DEFAULT_LOOK, type RiderLook } from './riderLook';
import type { CourseFile } from './course';
import type { Leg, LonLat, Place } from './drawn';
import type { GarminStatus } from './garmin';
import type { Stretch } from './roads';
import type { RemoteCommand, RemoteState, RemoteStatus } from './remote';
import type { TrainerData, TrainerLoad } from './fec';
import type { Season } from './season';
import type { EffortStats, Ride, RideHeader, RideSamples, RideSummary } from './rides';
import { CALM, type Conditions } from './raceDay';
import { DEFAULT_FUEL, type Fuel } from './rehearsal';
import type { SegmentEffort } from './segments';
import type { PlanProgress } from './plans';
import { DEFAULT_VOICE, type VoiceSettings } from './cues';
import type { Volumes } from './sounds';
import type { DriftReading } from './drift';
import type { RideStats, WeeklyGoal } from './training';
import type { SeasonChoice } from './timeOfYear';
import type { WeatherChoice } from './weather';
import type { RunState, Workout } from './workout';

/** In the order they are listed. Only the trainer is needed; a power meter or cadence sensor takes the place of its numbers. */
export const DEVICE_KINDS = ['trainer', 'heartRate', 'power', 'cadence'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export const DEVICE_NAMES: Record<DeviceKind, string> = {
  trainer: 'Trainer', heartRate: 'Heart rate monitor', power: 'Power meter', cadence: 'Cadence sensor',
};

export interface SavedDevice { kind: DeviceKind; via: 'ant' | 'ble'; id: string; name: string }

/** What the ride screen can show beside your watts, in the order it is listed. */
export const RIDE_NUMBERS = [
  { id: 'hr', name: 'Heart rate' }, { id: 'cadence', name: 'Cadence' }, { id: 'kj', name: 'Kilojoules' },
  { id: 'avgPower', name: 'Average watts' }, { id: 'wkg', name: 'W/kg' }, { id: 'zone', name: 'Power zone' },
  { id: 'powerGraph', name: 'Power graph' }, { id: 'heartGraph', name: 'Heart rate graph' },
  { id: 'speed', name: 'Speed' }, { id: 'avgSpeed', name: 'Average speed' }, { id: 'grade', name: 'Gradient' },
  { id: 'dist', name: 'Distance ridden' }, { id: 'left', name: 'Distance to go' }, { id: 'time', name: 'Time' },
    { id: 'ascent', name: 'Height climbed' },
] as const;
export type RideNumber = (typeof RIDE_NUMBERS)[number]['id'];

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
  /** Loudness of the whole ride, 0 to 1. */
  loudness: number;
  /** Loudness of each kind of ride sound, 0 to 1. */
  volumes: Volumes;
  /** The voice that says what comes next. */
  voice: VoiceSettings;
  graphics: 'full' | 'light';
  weather: WeatherChoice;
  timeOfYear: SeasonChoice;
  /** The look of your own bike in the ride. */
  bike: BikeId;
  bikeColor: string;
  look: RiderLook;
  devices: SavedDevice[];
  /** Taken off the ride screen. Kept this way round so a number added later shows. */
  hidden: RideNumber[];
  /** The rider has checked weight and FTP, which start out as guesses. */
  profileSet: boolean;
  /** The route ridden or looked at last; empty before the first. */
  courseId: string;
  weeklyGoal: WeeklyGoal;
  /** The season being raced, or the last one. */
  season: Season | null;
  /** The weather to plan a race for. */
  raceDay: Conditions;
  /** What to be reminded of in a rehearsal. */
  fuel: Fuel;
}

export const DEFAULT_SETTINGS: Settings = {
  riderKg: 75, bikeKg: 9, cda: CDA, crr: CRR, drafting: false, ftp: 200, units: 'metric', trainerFeel: 1, bots: 14, paceWkg: 0,
    sound: true, loudness: 1, volumes: { road: 0.6, bike: 0.6, riders: 0.6, nature: 0.6 }, voice: DEFAULT_VOICE, graphics: 'full',
    weather: 'day', timeOfYear: 'date', bike: 'triathlon', bikeColor: '#1d5f7a', look: DEFAULT_LOOK, devices: [], hidden: [],
    profileSet: false, courseId: '', weeklyGoal: { unit: 'hours', amount: 0 }, season: null, raceDay: CALM, fuel: DEFAULT_FUEL,
};

export type AntEvent =
  | { type: 'found'; device: SavedDevice }
  | { type: 'data'; kind: DeviceKind; data: TrainerData }
  /** A page about a spin-down, as the trainer sent it. */
  | { type: 'calibration'; page: number[] }
  | { type: 'signal'; kind: SavedDevice['kind']; live: boolean }
  | { type: 'status'; state: 'off' | 'scanning' | 'connected' | 'error'; message?: string };

export type UpdateStatus =
  | { state: 'off' | 'checking' | 'latest' | 'needsKey' }
  | { state: 'downloading' | 'ready'; version: string }
  | { state: 'error'; message: string };

/** What became of a finished ride. The ride itself is safe even when its FIT file could not be written. */
export interface SavedRide { fitPath: string | null; fitError?: string }

export type RideWithEfforts = RideSummary & { efforts: EffortStats[]; kilojoules: number; stats: RideStats; drift: DriftReading };

/** A ride that was cut off, with the place it had reached in its workout. */
export interface RecoveredRide { ride: Ride; run: RunState | null }

/** Everything the screens may ask of the desktop side. */
export interface Api {
  settings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
  courses(): Promise<CourseFile[]>;
  /** A picture of one square of the map. */
  mapTile(zoom: number, x: number, y: number): Promise<Uint8Array>;
  findPlace(words: string): Promise<Place[]>;
  /** The way by bike along roads and paths. */
  mapRoute(from: LonLat, to: LonLat): Promise<Leg>;
  /** The drawn route with its real heights. `save` keeps it. */
  drawCourse(legs: Leg[], name: string, save: boolean): Promise<CourseFile>;
  importGpx(): Promise<{ course?: CourseFile; error?: string }>;
  deleteCourse(id: string): Promise<void>;
  /** The rider's own workouts; the built-in ones are part of the app. */
  workouts(): Promise<Workout[]>;
  saveWorkout(w: Workout): Promise<Workout>;
  deleteWorkout(id: string): Promise<void>;
  /** Asks for workout files. One bad file does not stop the others. */
  importWorkouts(): Promise<{ added: Workout[]; errors: string[] }>;
  /** The training plan being followed, if any. */
  plan(): Promise<PlanProgress | null>;
  savePlan(p: PlanProgress | null): Promise<PlanProgress | null>;
  rides(): Promise<RideWithEfforts[]>;
  ride(id: string): Promise<Ride | null>;
  deleteRide(id: string): Promise<void>;
  /** Starts the crash-safe log for a ride. */
  beginRide(header: RideHeader): Promise<void>;
  logRide(rows: RideSamples, efforts: SegmentEffort[], run?: RunState | null, route?: Stretch[]): Promise<void>;
  /** Saves the finished ride and its FIT file; null when it was too short to keep. */
  endRide(ride: Ride): Promise<SavedRide | null>;
  /** The ride that was cut off last time and has since been saved. Answers once. */
  recovered(): Promise<RecoveredRide | null>;
  /** The rider has answered, so it is not offered again. */
  recoveredSeen(carryOn: boolean): Promise<void>;
  /** The window is closing and the rider chose to end the ride. */
  onEndRide(fn: () => void): void;
  updateStatus(): Promise<UpdateStatus>;
  onUpdate(fn: (s: UpdateStatus) => void): void;
  checkForUpdate(): Promise<void>;
  /** Stores a GitHub key that can read the private repository, then checks again. Empty removes it. */
  setUpdateKey(key: string): Promise<void>;
  installUpdate(): Promise<void>;
  showFit(rideId: string): Promise<boolean>;
  remoteStatus(): Promise<RemoteStatus>;
  remoteSet(on: boolean): Promise<void>;
  /** Show a number for pairing a phone, or take it away. */
  remotePair(on: boolean): Promise<void>;
  remoteForget(phoneId: string): Promise<void>;
  /** What paired phones see of the ride; null when there is none. */
  remoteShow(state: RemoteState | null): void;
  onRemote(fn: (c: RemoteCommand) => void): void;
  onRemoteStatus(fn: (s: RemoteStatus) => void): void;
  garminStatus(): Promise<GarminStatus>;
  onGarmin(fn: (s: GarminStatus) => void): void;
  /** Opens Garmin's own sign-in page in a window. */
  garminSignIn(): Promise<void>;
  garminSignOut(): Promise<void>;
  garminAuto(on: boolean): Promise<void>;
  garminSend(rideId: string): Promise<void>;
  garminSendWaiting(): Promise<void>;
  /** Saves a JPEG picture of the ride and answers where it went. */
  savePhoto(jpeg: Uint8Array, courseName: string): Promise<string>;
  /** Opens the folder with the photos of rides. */
  showPhotos(): Promise<void>;
  /** Saves an MP4 clip of a replay and answers where it went. */
  saveClip(mp4: Uint8Array, courseName: string): Promise<string>;
  /** Opens the folder with the clips. */
  showClips(): Promise<void>;
  antScan(): Promise<void>;
  antConnect(): Promise<void>;
  antStop(): Promise<void>;
  setLoad(load: TrainerLoad): void;
  /** Ask an ANT+ trainer for a spin-down, or go back to sending it the load. */
  calibrateAnt(on: boolean): Promise<void>;
  onAnt(fn: (e: AntEvent) => void): void;
  /** Bluetooth devices seen while a search is open. */
  onBleFound(fn: (devices: { id: string; name: string }[]) => void): void;
  pickBle(id: string): void;
  /** Look for a device used before, without a click. Runs `window.reconnectBle(kind)` once the search may start. */
  bleReconnect(kind: SavedDevice['kind'], id: string, name: string): Promise<void>;
  version: string;
}
