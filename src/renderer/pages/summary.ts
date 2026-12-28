import { Course } from '../../shared/course';
import { canReplay } from '../../shared/replay';
import { caloriesFor, leaderboards, placeOf, type Ride, rideTotals } from '../../shared/rides';
import { asRidden } from '../../shared/roads';
import { sectionBetween, SHORTEST } from '../../shared/section';
import { findSegments } from '../../shared/segments';
import { finishOf } from '../../shared/session';
import { confirmDelete, notice } from '../ui/dialogs';
import { fmt, h, tableHead } from '../ui/dom';
import { driftResult } from '../ui/drift';
import { garminRide } from '../ui/garmin';
import { pacingResult } from '../ui/pacing';
import { rideCurve } from '../ui/powerCurve';
import type { App } from './app';
import { partOf, partText, showBoard } from './boards';
import { ftpSuggestion, goalLine, pictureText, raceResult, routeResult, stepResults, workoutResult } from './results';
import { RideCharts, rideFigures } from './rideCharts';

export interface SummaryOptions {
  saved: boolean;
  /** How saving went. */
  note: string;
  close: () => void;
  /** Saves again, when it failed. */
  retry?: () => void;
  replay: (scenery: Course) => void;
}

/** One ride in numbers, charts and results. */
export function summary(app: App, ride: Ride, o: SummaryOptions): HTMLElement {
  const found = app.courses.find((x) => x.file.id === ride.courseId); // an imported course may since have been deleted
  const c = found && asRidden(found, ride);
  const charts = new RideCharts();
  const el = h('section', { class: 'panel' },
    title(ride, c),
    numbers(ride),
    ride.workout ? workoutResult(app, ride.workout, ride.demo) : null,
    ride.race ? raceResult(ride.race, ride.demo) : null,
    routeResult(app, ride, c),
    pacingResult(ride, charts.figure),
    ftpSuggestion(app, ride),
    o.saved && !ride.demo ? goalLine(app, ride) : null,
    ride.workout?.steps?.length ? stepResults(ride.workout.steps, charts) : null,
    driftResult(ride),
    rideCurve(ride, app.rides),
    rideFigures(ride, c, charts),
    ride.efforts.length ? effortTable(app, ride, c) : null,
    ride.demo ? h('p', {}, 'This was a try-out without a trainer, so it does not count towards your best times.') : null,
    o.note ? h('p', {}, o.note) : null,
    ride.picture ? h('p', { class: 'small' }, pictureText(ride.picture)) : null,
    o.saved ? garminRide(ride) : null,
    h('div', { class: 'row' },
      o.retry ? h('button', { class: 'primary', onClick: o.retry }, 'Try saving again') : null,
      h('button', { class: o.retry ? '' : 'primary', onClick: o.close }, 'Done'),
      c && o.saved ? restButton(app, ride, c, o.close) : null,
      found && canReplay(ride) ? h('button', { onClick: () => o.replay(found) }, 'Watch replay') : null,
      o.saved ? h('button', { onClick: () => showFit(ride.id) }, 'Show FIT file') : null,
      o.saved ? h('button', { class: 'danger', onClick: () => deleteRide(app, ride, o.close) }, 'Delete ride') : null));
  charts.follow(el);
  return el;
}

function title(ride: Ride, c: Course | undefined): HTMLElement {
  const part = ride.workout ? null : partOf(ride, c);
  const finish = ride.finish ? ` in ${fmt.time(ride.finish.seconds)}` : '';
  return h('div', {},
    h('h2', {}, ride.finished ? `${ride.courseName} finished${finish}` : ride.courseName),
    part ? h('p', {}, `Part of the course, ${partText(part)}`) : null,
    h('p', { class: 'small' }, new Date(ride.startedAt).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })));
}

function numbers(ride: Ride): HTMLElement {
  const { kilojoules, avgCadence } = rideTotals(ride.samples);
  const stat = (v: string, name: string) => h('div', { class: 'cell' }, h('b', {}, v), h('span', {}, name));
  return h('div', { class: 'stats' },
    stat(fmt.dist(ride.distance), fmt.distUnit()), stat(fmt.time(ride.seconds), 'ride time'),
    stat(fmt.speed(ride.distance / Math.max(1, ride.seconds)), `avg ${fmt.speedUnit()}`), stat(fmt.height(ride.ascent), 'climbed'),
    stat(Math.round(kilojoules).toLocaleString(), 'kJ'), stat(`≈ ${Math.round(caloriesFor(kilojoules)).toLocaleString()}`, 'calories'),
    stat(String(ride.avgPower), 'avg watts'), stat(ride.avgHr ? String(ride.avgHr) : '--', 'avg bpm'),
    stat(avgCadence ? String(avgCadence) : '--', 'avg rpm'));
}

/** Every climb and sprint of the ride against your best before it. */
function effortTable(app: App, ride: Ride, c: Course | undefined): HTMLElement {
  const segments = c ? findSegments(c) : [];
  const before = leaderboards(app.rides.filter((r) => r.startedAt < ride.startedAt), ride.courseId);
  const boards = leaderboards(app.rides, ride.courseId);
  const row = (e: Ride['efforts'][number]) => {
    const best = before.get(e.segmentId)?.[0].seconds;
    const segment = segments.find((x) => x.id === e.segmentId);
    const board = boards.get(e.segmentId) ?? [];
    const place = placeOf(e.seconds, board.map((x) => x.seconds));
    const first = ride.demo ? '--' : 'First time';
    return h('tr', {},
      h('td', {}, segment?.name ?? 'Segment'), h('td', {}, String(e.lap + 1)), h('td', {}, fmt.time(e.seconds)),
      h('td', { class: !ride.demo && (best === undefined || e.seconds < best) ? 'gold' : '' },
        best === undefined ? first : fmt.gap(e.seconds - best)),
      h('td', {}, segment && board.length && !ride.demo
        ? h('button', { onClick: () => showBoard(app, segment, board, ride.id) }, `${fmt.place(place)} of ${board.length}`) : '--'));
  };
  return h('table', {}, tableHead('Segment', 'Lap', 'Time', 'Against your best', 'Leaderboard'), h('tbody', {}, ...ride.efforts.map(row)));
}

/** Rides the rest of a course that was left before its finish. */
function restButton({ choice, go }: App, ride: Ride, c: Course, close: () => void): HTMLElement | null {
  const to = ride.samples.d.at(-1)!;
  if (c.endless || ride.finished || ride.workout || to <= 100) return null;
  if (to >= finishOf(c, ride.laps ?? c.maxLaps, ride.finishDistance) - SHORTEST) return null;
  return h('button', { onClick: () => {
    choice.select(c);
    choice.laps = Math.min(c.maxLaps, ride.laps ?? choice.laps);
    choice.set(c, sectionBetween(Math.floor(to / 100) * 100, ride.finishDistance ?? Infinity, c.lapLength * choice.laps));
    close();
    go('ride');
  } }, `Start a ride from ${fmt.distU(to)}`);
}

export function deleteRide(app: App, ride: Pick<Ride, 'id' | 'startedAt'>, then: () => void): void {
  const text = `Delete your ride from ${fmt.date(ride.startedAt)}? Its segment times go too. The FIT file stays in your Documents folder.`;
  confirmDelete(text, 'Delete ride', async () => {
    await window.api.deleteRide(ride.id);
    await app.loadRides();
    then();
  });
}

export function showFit(id: string): void {
  window.api.showFit(id).then((ok) => { if (!ok) notice('This ride could not be found.'); }, (e: Error) => notice(e.message));
}
