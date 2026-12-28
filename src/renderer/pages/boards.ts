import { Course } from '../../shared/course';
import { type BoardEntry, placeOf, type Ride, routeTimes, sectionTimes } from '../../shared/rides';
import type { Section } from '../../shared/section';
import type { Segment } from '../../shared/segments';
import { openDialog } from '../ui/dialogs';
import { fmt, h, tableHead } from '../ui/dom';
import type { App } from './app';

export const lapsText = (n: number): string => (n === 1 ? '1 lap' : `${n} laps`);
export const partText = (s: Section): string => `${fmt.dist(s.start)} to ${fmt.distU(s.finish)}`;

/** The part of the course a ride was set to cover, or nothing when it was all of it. */
export function partOf(r: Pick<Ride, 'startDistance' | 'finishDistance' | 'laps'>, c: Course | undefined): Section | null {
  const finish = r.finishDistance ?? (c && c.lapLength * Math.min(r.laps ?? 1, c.maxLaps));
  return finish && (r.finishDistance || r.startDistance > 0) ? { start: r.startDistance, finish } : null;
}

/** A leaderboard of your own times. */
interface Board {
  title: string;
  detail: string;
  times: BoardEntry[];
  /** The ride whose summary is open, to mark its row. */
  current?: string;
  /** What to say while there are no times. */
  empty?: string;
  showLap?: boolean;
}

/** All your efforts on one segment, fastest first. */
export function showBoard(app: App, segment: Segment, times: BoardEntry[], current?: string): void {
  const kind = segment.kind === 'climb' ? 'Climb' : 'Sprint';
  showTimes(app, {
    title: segment.name, detail: `${kind}, ${fmt.distU(segment.end - segment.start)} at ${fmt.pct(segment.avgGrade)}`,
    times, current, showLap: true, empty: 'No times yet. Ride the whole segment from its start to get on the board.',
  });
}

/** All your times for the same part of a course. */
export function showPart(app: App, c: Course, part: Section, times: BoardEntry[], current?: string): void {
  showTimes(app, { title: c.file.name, detail: `Part of the course, ${partText(part)}`, times, current });
}

/** All your times for a whole route. */
export function showRoute(app: App, c: Course, laps: number, times: BoardEntry[], current?: string): void {
  showTimes(app, {
    title: c.file.name, detail: `Whole route${c.maxLaps > 1 ? `, ${lapsText(laps)}` : ''}, ${fmt.distU(c.lapLength * laps)}`,
    times, current, empty: 'No times yet. Ride from the start line to the finish to get on the board.',
  });
}

function showTimes(app: App, { title, detail, times, current, empty = '', showLap = false }: Board): void {
  const all = times.map((x) => x.seconds);
  const open = (e: BoardEntry) => {
    if (e.rideId === current) return 'This ride';
    return app.summaryOpen ? '' : h('button', { onClick: () => { d.close(); void app.openRide(e.rideId, 'ride'); } }, 'Open ride');
  };
  const row = (e: BoardEntry) => h('tr', { class: e.rideId === current ? 'current' : undefined },
    h('td', {}, fmt.place(placeOf(e.seconds, all))), h('td', {}, h('b', {}, fmt.time(e.seconds))),
    h('td', {}, e === times[0] ? '' : fmt.gap(e.seconds - times[0].seconds)),
    h('td', {}, e.avgPower ? String(e.avgPower) : '--'), h('td', {}, e.avgHr ? String(e.avgHr) : '--'),
    showLap ? h('td', {}, String(e.lap + 1)) : null, h('td', {}, fmt.date(e.startedAt)), h('td', {}, open(e)));
  const d: HTMLDialogElement = openDialog({ class: 'board' },
    h('h2', {}, title),
    h('p', { class: 'small' }, detail),
    times.length ? h('div', { class: 'board-rows' }, h('table', {},
      tableHead('', 'Time', 'Behind', 'Avg watts', 'Avg bpm', ...(showLap ? ['Lap'] : []), 'Date', ''), h('tbody', {}, ...times.map(row))))
      : h('p', {}, empty),
    h('button', { class: 'primary', onClick: () => d.close() }, 'Close'));
}

const bestButton = (text: string, board: BoardEntry[], open: () => void): HTMLElement => h('button', { class: 'route-best', onClick: open },
  text, h('b', {}, fmt.time(board[0].seconds)), board.length > 1 ? ` of ${board.length} rides` : '');

/** The best time for the chosen number of laps, which opens all of them. */
export function bestRoute(app: App, c: Course, laps: number): HTMLElement | null {
  const board = routeTimes(app.rides, { id: c.file.id, lapLength: c.lapLength }).get(laps);
  return board ? bestButton('Your best for the whole route: ', board, () => showRoute(app, c, laps, board)) : null;
}

export function bestPart(app: App, c: Course, part: Section): HTMLElement | null {
  const board = sectionTimes(app.rides, { id: c.file.id, lapLength: c.lapLength, isLoop: c.isLoop }, part);
  return board.length ? bestButton('Your best for this part: ', board, () => showPart(app, c, part, board)) : null;
}
