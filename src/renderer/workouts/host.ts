import type { Course } from '../../shared/course';
import type { RiderBody } from '../../shared/physics';
import type { SuggestRide } from '../../shared/suggest';
import type { Workout } from '../../shared/workout';

/** What the Workouts tab needs from the rest of the app. */
export interface WorkoutsHost {
  settings(): RiderBody & { ftp: number };
  saveFtp(ftp: number): Promise<void>;
  rides(): SuggestRide[];
  courses(): Course[];
  course(): Course;
  selectCourse(c: Course): void;
  /** A trainer is set up. It may still be asleep. */
  trainerReady(): boolean;
  /** What is missing before a ride with the trainer can start. */
  trainerHint(): HTMLElement | null;
  start(workout: Workout, demo: boolean): void;
  redraw(): void;
  whenShown(fn: () => void): void;
  confirm(text: string, label: string, act: () => Promise<void>): void;
  notice(text: string): void;
}
