import type { RemoteCommand, RemoteState } from '../../shared/remote';
import type { RideSession } from '../../shared/session';
import { fmt } from '../ui/dom';
import type { RideFacts, RideState } from './rideState';

export interface PhoneView extends RideFacts {
  state: RideState;
  /** The junction on screen, if there is one. */
  junction: RideSession['junction'];
  /** The reminder to eat or drink on screen. */
  reminder: string | null;
  canTuck: boolean;
  tucked: boolean;
}

/** What a paired phone shows of the ride, and what it may ask for now. */
export function phoneState(v: PhoneView): RemoteState {
  const { session, state } = v;
  const { input, workout } = session;
  const picked = session.paused || !v.junction || v.junction.final ? null : v.junction;
  const beside = picked && { left: picked.ways[picked.picked - 1]?.name, right: picked.ways[picked.picked + 1]?.name };
  const workoutLeft = workout?.left ?? null;
  const toGo = session.crossed ? 'finished' : fmt.distU(state.toGo);
  return {
    paused: session.paused, ...(beside && { junction: beside }), can: allowed(v, beside),
    watts: String(Math.round(state.watts)),
    heart: input.hr ? String(Math.round(input.hr)) : '--', cadence: String(Math.round(input.cadence)),
    speed: `${fmt.speed(session.speed)} ${fmt.speedUnit()}`, grade: fmt.pct(session.grade),
    left: workoutLeft === null ? toGo : fmt.time(Math.ceil(workoutLeft)), time: fmt.time(session.time),
    goal: goal(v),
    holding: state.inWorkout ? !!workout?.hold : state.lock.watts !== null, tucked: v.tucked,
  };
}

function allowed({ session, state, demo, canTuck }: PhoneView, beside: { left?: string; right?: string } | null): RemoteCommand[] {
  if (session.paused) return ['resume', 'camera', 'end'];
  const workout = !!session.workout?.adjustable;
  const power = workout || (!state.inWorkout && (state.lock.watts !== null || demo));
  const can: [RemoteCommand, boolean][] = [
    ['pause', true], ['left', !!beside?.left], ['right', !!beside?.right], ['easier', power], ['harder', power],
    ['skip', workout], ['minute', workout], ['hold', workout], ['lock', !state.inWorkout],
    ['camera', true], ['photo', true], ['tuck', canTuck], ['rejoin', !!session.pace], ['turn', !session.racing], ['end', true],
  ];
  return can.filter(([, now]) => now).map(([c]) => c);
}

/** What to aim for: the workout's step, the held power, or the pacing plan. */
function goal({ session, state, plan, reminder }: PhoneView): RemoteState['goal'] {
  const run = session.workout;
  if (run && !run.done) {
    const scale = run.adjustable ? `, at ${Math.round(run.scale * 100)}%` : '';
    return {
      title: run.block.label, value: run.target === null ? 'Free' : `${run.target} W`,
      detail: `${fmt.time(Math.ceil(run.remaining))} left${scale}. ${run.next ? `Next: ${run.next.label}` : 'Last step'}`,
    };
  }
  const { watts } = state.lock;
  if (watts !== null) return { title: 'Holding your power', value: `${watts} W`, detail: 'The hills are left out' };
  if (!plan || !state.planned) return null;
  return { title: 'Pacing plan', value: `${plan.target(session.distance)} W`, detail: reminder ?? 'Aim for this' };
}
