import { lastSetup, type RideSetup } from '../../shared/quickStart';
import { Roads } from '../../shared/roads';
import { suggestRide } from '../../shared/suggest';
import { LIBRARY } from '../../shared/workoutLibrary';
import { fmt, h } from '../ui/dom';
import type { App } from './app';
import { lapsText, partText } from './boards';
import { bodyFields } from './bodyFields';
import { trainerReady } from './trainer';

/** Shown until the rider has looked at the numbers that speed, calories and workouts depend on. */
export function profileCard(app: App): HTMLElement {
  return h('div', { class: 'panel profile' },
    h('h3', {}, 'Before you ride: are these right?'),
    h('p', { class: 'small' },
      'Your speed, calories and workouts are worked out from them. You can change them later under Settings. If you do not know your FTP, take a test under Workouts.'),
    h('div', { class: 'options' }, ...bodyFields(app)),
    h('button', { class: 'primary', onClick: () => void app.save({ profileSet: true }).then(app.render) }, 'These are right'));
}

/** The ways to be riding with one press. */
export function quickStart(app: App): HTMLElement | null {
  const cards = [todayCard(app), againCard(app)].filter((x) => x !== null);
  return cards.length ? h('div', { class: 'today' }, ...cards) : null;
}

/** The last ride once more, unless the page already shows it. */
function againCard(app: App): HTMLElement | null {
  const last = lastSetup(app.rides, app.courses);
  if (!last) return null;
  const { course: c, ...setup } = last;
  const same = c === app.course && (Object.keys(setup) as (keyof typeof setup)[]).every((k) => setup[k] === app.choice[k]);
  if (same) return null;
  const demo = !trainerReady(app);
  return h('div', { class: 'panel plan-next' },
    h('span', {}, 'Last time: ', h('b', {}, c.file.name), `, ${setupText(last)}.`),
    h('button', { onClick: () => { app.choice.select(c); Object.assign(app.choice, setup); void app.start(demo); } },
      demo ? 'Ride it again without a trainer' : 'Ride it again'));
}

export function setupText({ course: c, laps, start, finish, race, pacing, rehearse, place }: RideSetup): string {
  if (c instanceof Roads) return `from ${c.file.network!.starts[place].name}`;
  const end = c.lapLength * laps;
  return [
    start || finish ? partText({ start, finish: finish ?? end }) : c.maxLaps > 1 ? lapsText(laps) : fmt.distU(end),
    race && 'a race',
    pacing && (rehearse ? 'as a race rehearsal' : `with target watts at ${pacing}%`),
  ].filter(Boolean).join(', ');
}

/** What to ride today: the plan's next ride, or one that suits the last weeks. */
function todayCard(app: App): HTMLElement | null {
  const next = app.workouts.nextInPlan();
  const race = app.workouts.aroundRace();
  if (!next && !race && !app.rides.some((r) => !r.demo)) return null;
  const s = race ?? suggestRide(app.rides, app.settings.ftp,
    next && { workoutId: next.workout.id, plan: `${next.plan}, week ${next.week}`, day: next.day });
  const workout = LIBRARY.find((w) => w.id === s.workoutId);
  const change = app.workouts.adjustment();
  const on = workout && trainerReady(app) ? app.workouts.courseFor(workout) : null;
  const today = h('div', { class: 'panel plan-next' },
    h('span', {}, 'Today: ', h('b', {}, workout?.name ?? 'Rest'), `. ${s.reason}`),
    h('div', { class: 'row' },
      s.putOff ? h('button', { onClick: () => void app.workouts.putOffNext() }, `Move ${next!.workout.name} to tomorrow`) : null,
      next?.day ? h('button', { onClick: () => { app.workouts.showPlan(); app.go('workouts'); } }, 'Your week') : null,
      workout ? h('button', { onClick: () => { app.workouts.open(workout.id); app.go('workouts'); } }, 'Open workout') : null,
      workout && on ? h('button', { title: `On ${on.file.name}`,
        onClick: () => { if (on !== app.course) app.choice.select(on); void app.start(false, workout); } }, 'Start workout') : null));
  return change ? h('div', { class: 'today' }, today, change) : today;
}
