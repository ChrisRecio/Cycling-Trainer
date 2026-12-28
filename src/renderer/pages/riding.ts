import type { RecoveredRide } from '../../shared/api';
import { Course } from '../../shared/course';
import { dayOf } from '../../shared/plans';
import { leaderboards, type Ride } from '../../shared/rides';
import type { Workout } from '../../shared/workout';
import { notice, openDialog } from '../ui/dialogs';
import { fmt, h } from '../ui/dom';
import { openReplay } from '../ui/replay';
import { RideScreen } from '../ride/rideScreen';
import { loadWorld, type WorldAssets } from '../world/loading';
import type { App, Tab } from './app';
import { type RideRequest, setUpRide } from './rideSetup';
import type { Cover } from './shell';
import { summary } from './summary';

/** What of the shell a ride needs besides what the pages do. */
export interface Stage extends App {
  tab: Tab;
  readonly covered: Cover;
  show(...content: HTMLElement[]): void;
}

/** From the press on Ride to the summary, and replays of what was ridden. */
export class Riding {
  screen: RideScreen | null = null;

  constructor(private readonly app: Stage) {}

  /** Offer to carry on a ride that a crash or power cut ended. It is already saved as it stands. */
  offerToContinue({ ride, run }: RecoveredRide): void {
    const { app } = this;
    const c = app.courses.find((x) => x.file.id === ride.courseId);
    // A test cannot be picked up partway.
    const possible = !!c && (!ride.workout || !!run);
    let carryingOn = false;
    const d = openDialog({},
      h('h3', {}, 'Your last ride was cut off'),
      h('p', {}, ride.workout ? `${ride.workout.name}, ` : '',
        `${ride.courseName}, ${fmt.distU(ride.distance)} in ${fmt.time(ride.seconds)}, has been saved.`,
        possible ? ' You can carry on from where it stopped.' : ''),
      h('div', { class: 'row' },
        possible ? h('button', { class: 'primary', onClick: () => {
          carryingOn = true;
          d.close();
          app.choice.select(c);
          void this.start(ride.demo, run?.workout, { ride, run });
        } }, 'Carry on riding') : null,
        h('button', { onClick: () => d.close() }, possible ? 'Leave it there' : 'OK')));
    d.addEventListener('close', () => {
      void window.api.recoveredSeen(carryingOn);
      if (!carryingOn) void this.planDone(ride);
    });
  }

  async start(demo: boolean, workout?: Workout, cutOff?: RecoveredRide, stage?: number): Promise<void> {
    const { app } = this;
    if (app.covered.loading) return;
    const c = app.course;
    if (app.settings.courseId !== c.file.id) void app.save({ courseId: c.file.id });
    app.covered.loading = true;
    app.show(h('main', { class: 'loading', role: 'status' }, h('p', {}, `Loading ${c.file.name}…`)));
    try {
      const assets = await loadWorld(c);
      // Building the first stretch of the course blocks drawing, so let the message appear first.
      await new Promise((done) => { setTimeout(done, 50); });
      await this.open(c, assets, { demo, workout, cutOff, stage });
    } catch (e) {
      this.leaveRide();
      document.querySelector('section.ride')?.remove();
      notice(`The ride could not start: ${(e as Error).message}`);
    }
    app.covered.loading = false;
    app.render();
  }

  private async open(c: Course, assets: WorldAssets, ask: RideRequest): Promise<void> {
    const { app } = this;
    const { scene, ...ride } = await setUpRide(app, c, ask);
    const screen = new RideScreen({
      ...ride, scenery: c, assets, settings: { ...app.settings, weather: scene.weather, timeOfYear: scene.season }, devices: app.devices,
        demo: ask.demo,
      times: new Map([...leaderboards(app.rides, c.file.id)].map(([id, board]) => [id, board.map((e) => e.seconds)])),
      onSettings: app.save,
      onDone: (done) => void this.finish(done),
    });
    await screen.start();
    this.screen = screen;
    app.covered.riding = true;
    (window as unknown as { __ride: unknown }).__ride = screen;
    app.show();
  }

  private leaveRide(): void {
    this.screen = null;
    this.app.covered.riding = false;
  }

  async finish(ride: Ride): Promise<void> {
    const { app } = this;
    let saved = false;
    let note = 'Saved.';
    let failed = false;
    try {
      const result = await window.api.endRide(ride);
      saved = !!result;
      if (!result) note = 'This ride was under 30 seconds, so it was not saved.';
      else if (result.fitError) note = `The ride is saved, but not its FIT file: ${result.fitError}`;
    } catch (e) {
      failed = true;
      note = `The ride could not be saved: ${(e as Error).message} Free some disk space and try again. `
        + 'Closing the app is safe too: it keeps a backup and tries again at the next start.';
    }
    // The ride is safe by now, so a plan that cannot be saved must not hold up its summary.
    if (saved) await this.planDone(ride);
    await app.loadRides().catch(() => {}); // the summary can do with the list as it was
    this.leaveRide();
    this.summary(ride, saved, note, ride.race?.season ? 'races' : 'ride', failed ? () => void this.finish(ride) : undefined);
  }

  /** Tick a finished workout off in the training plan. */
  private async planDone({ demo, workout, startedAt }: Ride): Promise<void> {
    if (demo || !workout?.mainDone || !workout.id) return;
    try { await this.app.workouts.finished(workout.id, dayOf(new Date(startedAt))); } catch { /* it can still be ticked by hand */ }
  }

  private async replay(ride: Ride, scenery: Course): Promise<void> {
    const { covered, settings } = this.app;
    if (covered.loading) return;
    covered.loading = true;
    try { (window as unknown as { __replay: unknown }).__replay = await openReplay(ride, scenery, settings); } catch (e) {
      document.querySelector('section.replay')?.remove();
      notice(`The replay could not start: ${(e as Error).message}`);
    }
    covered.loading = false;
  }

  async openRide(id: string, back: Tab = 'history'): Promise<void> {
    const ride = await window.api.ride(id);
    if (ride) this.summary(ride, true, '', back);
    else notice('This ride could not be found.');
  }

  private summary(ride: Ride, saved: boolean, note: string, back: Tab, retry?: () => void): void {
    const { app } = this;
    app.covered.summary = true;
    const close = () => {
      app.covered.summary = false;
      app.tab = back;
      app.render();
    };
    app.show(h('main', { class: 'summary' }, summary(app, ride,
      { saved, note, close, retry, replay: (scenery) => void this.replay(ride, scenery) })));
  }
}
