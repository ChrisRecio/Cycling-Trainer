import type { RiderInput } from '../../shared/session';
import type { RideScreenOptions, RideState } from './rideState';

const EASY = 0.7;
const STEP = 10;
const MOST = 800;

/** Stands in for a trainer when there is none. */
export class DemoRider {
  private power: number;

  constructor(private readonly o: Pick<RideScreenOptions, 'session' | 'plan' | 'settings'>, private readonly state: RideState) {
    this.power = Math.round(o.settings.ftp * EASY);
  }

  /** Pedals harder or easier. */
  change(steps: number): void { this.power = Math.min(MOST, Math.max(0, this.power + steps * STEP)); }

  read(): RiderInput {
    const { plan, session, settings: { ftp } } = this.o;
    const run = session.workout;
    // The pretend rider follows the workout and gives in a third above FTP, as a real one would.
    if (run && run.target !== null) this.power = run.inRamp && run.target > ftp * 1.35 ? 0 : run.target;
    else if (run && this.power < ftp * EASY) this.power = Math.round(ftp * EASY);
    if (plan && this.state.planned) this.power = plan.target(session.distance);
    if (this.state.lock.watts !== null) this.power = this.state.lock.watts;
    const wobble = 1 + 0.03 * Math.sin(performance.now() / 900);
    return {
      power: Math.round(this.power * wobble), cadence: this.power ? 86 : 0,
      hr: Math.round(95 + 70 * Math.min(1.1, this.power / ftp)),
    };
  }
}
