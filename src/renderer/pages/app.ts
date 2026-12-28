import type { RecoveredRide, RideWithEfforts, Settings, UpdateStatus } from '../../shared/api';
import type { Course } from '../../shared/course';
import type { Workout } from '../../shared/workout';
import type { Devices } from '../devices';
import type { WorkoutsTab } from '../workouts/workouts';
import type { Choice } from './choice';

export type Tab = 'ride' | 'races' | 'workouts' | 'devices' | 'history' | 'settings';

/** What the pages may see of the app and ask of it. The functions can be handed on without their owner. */
export interface App {
  readonly settings: Settings;
  readonly courses: Course[];
  readonly rides: RideWithEfforts[];
  readonly devices: Devices;
  readonly update: UpdateStatus;
  readonly workouts: WorkoutsTab;
  readonly choice: Choice;
  /** The chosen course. */
  readonly course: Course;
  /** The course to show when none was chosen, or the chosen one is gone. */
  readonly firstCourse: Course;
  /** A summary is on screen, and stays there until it is closed. */
  readonly summaryOpen: boolean;
  readonly save: (patch: Partial<Settings>) => Promise<void>;
  readonly render: () => void;
  readonly go: (tab: Tab) => void;
  /** Draw once the element is on the page and has a size. */
  readonly whenShown: (fn: () => void) => void;
  readonly loadCourses: () => Promise<void>;
  readonly loadRides: () => Promise<void>;
  readonly start: (demo: boolean, workout?: Workout, resume?: RecoveredRide, stage?: number) => Promise<void>;
  readonly openRide: (id: string, back?: Tab) => Promise<void>;
}

/** One tab of the app. */
export interface Page {
  view(): HTMLElement;
  /** Another tab is shown instead. */
  leave?(): void;
}
