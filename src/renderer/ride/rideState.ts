import type { Settings } from '../../shared/api';
import type { Course } from '../../shared/course';
import type { Cue } from '../../shared/cues';
import type { PacingPlan } from '../../shared/pacing';
import { PowerLock } from '../../shared/powerHold';
import type { Fuel } from '../../shared/rehearsal';
import type { Ride } from '../../shared/rides';
import type { RideSession } from '../../shared/session';
import type { Devices } from '../devices';
import type { WorldAssets } from '../world/loading';

export interface RideScreenOptions {
  session: RideSession;
  plan: PacingPlan | null;
  /** What to be reminded to eat and drink while on the plan. */
  fuel: Fuel | null;
  course: Course;
  /** What the world is drawn from: the course, or all the roads it is part of. */
  scenery: Course;
  assets: WorldAssets;
  settings: Settings;
  devices: Devices;
  demo: boolean;
  /** Earlier times on each segment, fastest first. */
  times: Map<string, number[]>;
  /** The rider changed something from the pause menu, or a test arrived at a new FTP. */
  onSettings: (patch: Partial<Settings>) => Promise<void>;
  onDone: (ride: Ride) => void;
}

/** The ways a ride has to tell the rider something. */
export interface Feedback {
  toast(text: string, gold?: boolean): void;
  chime(good: boolean): void;
  say(...cues: Cue[]): void;
}

/** The parts of the options that the state of a ride follows from. */
export type RideFacts = Pick<RideScreenOptions, 'session' | 'plan' | 'demo'>;

/** What the cards, the keys and a paired phone all ask about the ride. */
export class RideState {
  readonly lock = new PowerLock();

  constructor(private readonly o: RideFacts) {}

  /** A workout decides the load itself until it is over. */
  get inWorkout(): boolean { return !!this.o.session.workout && !this.o.session.workout.done; }

  /** The plan holds until the finish, or until you turn around. */
  get planned(): boolean { return !!this.o.plan && !this.o.session.crossed && this.o.session.dir > 0; }

  /** The power to show: smoothed while riding, as measured while not. */
  get watts(): number {
    const { session } = this.o;
    return session.running ? session.power3s : session.input.power;
  }

  /** Metres to the finish, or to the next junction on roads without one. */
  get toGo(): number {
    const { session } = this.o;
    return session.trail ? session.junction?.distance ?? 0 : session.left;
  }
}
