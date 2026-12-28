import { Course } from '../../shared/course';
import type { PictureRecord } from '../../shared/frames';
import { RACE_LEVELS, type RaceLevel, type RaceRecord } from '../../shared/race';
import { type BoardEntry, type Ride, routeTimes, sectionTimes } from '../../shared/rides';
import { rivalOf } from '../../shared/rivals';
import { ftpShown, rideStats } from '../../shared/training';
import { FTP_RANGE, onTarget, type StepResult } from '../../shared/workout';
import { drawSteps } from '../ui/charts';
import { fmt, h, tableHead } from '../ui/dom';
import { goalText } from '../ui/training';
import type { App } from './app';
import { lapsText, partOf, showPart, showRoute } from './boards';
import { RideCharts } from './rideCharts';

const resultBox = (title: string, ...content: (Node | string | null)[]): HTMLElement =>
  h('div', { class: 'workout-result' }, h('strong', {}, title), ...content);

/** How smoothly the ride was drawn, and what that took. */
export function pictureText({ fps, low, busy, sharpness }: PictureRecord): string {
  const slowest = low < fps * 0.8 ? `, and ${Math.round(low)} at its slowest` : '';
  const card = busy === undefined ? '' : `. The graphics card was busy ${Math.round(busy * 100)}% of the time`;
  const sharp = sharpness > 0.985 ? '' : `, at ${Math.round(sharpness * 100)}% sharpness`;
  return `Picture: ${Math.round(fps)} frames a second${slowest}${card}${sharp}.`;
}

const FIELDS: Record<RaceLevel, string> = {
  easier: 'A field weaker than you.', even: 'A field about as strong as you.', harder: 'A field stronger than you.',
};

/** Where you came in the race, and everyone's time. */
export function raceResult({ level, riders, results, entries, season }: RaceRecord, demo: boolean): HTMLElement {
  if (!results) return resultBox('Race not finished', h('p', {}, `${RACE_LEVELS.find((l) => l.id === level)!.name}, ${riders} riders.`));
  const place = results.findIndex((r) => r.you) + 1;
  const behindYou = (name: string) => results.findIndex((r) => r.name === name) >= place;
  const firsts = (demo ? [] : entries ?? []).filter((e) => e.ahead && !e.behind && behindYou(e.name)).map((e) => e.name);
  const row = (r: (typeof results)[number], i: number) => h('tr', { class: r.you ? 'gold' : '' },
    h('td', {}, fmt.place(i + 1)),
    h('td', {}, r.name, entries && !r.you ? h('span', { class: 'small' }, ` ${rivalOf(r.name)?.style.name ?? ''}`) : ''),
    h('td', {}, fmt.time(r.seconds)), h('td', {}, i ? fmt.gap(r.seconds - results[0].seconds) : ''), h('td', {}, r.wkg.toFixed(1)));
  return resultBox(`${season ? `Season race ${season.stage + 1}` : 'Race'}: ${fmt.place(place)} of ${results.length}`,
    h('p', {}, FIELDS[level]),
    firsts.length ? h('p', {}, `You finished ahead of ${new Intl.ListFormat('en').format(firsts)} for the first time.`) : null,
    h('details', { open: true }, h('summary', {}, 'All results'),
      h('table', { class: 'race-results' }, tableHead('', 'Rider', 'Time', 'Behind', 'W/kg'), h('tbody', {}, ...results.map(row)))));
}

/** Your place among earlier rides of the whole route, or of the same part of it, when this one reached its finish. */
export function routeResult(app: App, ride: Ride, c: Course | undefined): HTMLElement | null {
  if (!c || c.endless) return null;
  const route = { id: c.file.id, lapLength: c.lapLength, isLoop: c.isLoop };
  const part = partOf(ride, c);
  if (part) {
    if (ride.workout || ride.demo || !ride.finish || ride.turned) return null;
    const board = sectionTimes(app.rides, route, part);
    return timeResult('This part of the course', ride.finish.seconds, earlier(board, ride), 'Your first time for this part.',
      board.length ? () => showPart(app, c, part, board, ride.id) : null);
  }
  const [mine] = routeTimes([ride], route);
  if (!mine) return null;
  const [laps, [{ seconds }]] = mine;
  const board = routeTimes(app.rides, route).get(laps) ?? [];
  return timeResult(`Whole route${c.maxLaps > 1 ? `, ${lapsText(laps)}` : ''}`, seconds, earlier(board, ride),
    'Your first time for this route.',
    board.length ? () => showRoute(app, c, laps, board, ride.id) : null);
}

/** The best time from before this ride. */
const earlier = (board: BoardEntry[], ride: Ride): number | undefined => board.find((e) => e.startedAt < ride.startedAt)?.seconds;

function timeResult(what: string, seconds: number, best: number | undefined, first: string, showAll: (() => void) | null): HTMLElement {
  const gap = seconds - (best ?? 0);
  const against = gap < 0 ? `A new best, by ${fmt.time(-gap)}.` : `${fmt.time(gap)} off your best at the time.`;
  return resultBox(`${what}: ${fmt.time(seconds)}`, h('p', {}, best === undefined ? first : against),
    showAll ? h('button', { onClick: showAll }, 'All your times') : null);
}

const DAY = 86400_000;
const SUGGEST_DAYS = 42;
const age = (ride: Ride) => Date.now() - Date.parse(ride.startedAt);

/** Offers a higher FTP when a recent ride shows one. Nothing changes until the rider says so. */
export function ftpSuggestion({ settings: { ftp: before }, save }: App, ride: Ride): HTMLElement | null {
  if (ride.demo || age(ride) > SUGGEST_DAYS * DAY || ride.workout?.ftpAfter !== undefined) return null; // a test has already set it
  const shown = Math.min(FTP_RANGE.max, ftpShown(rideStats(ride.samples)) ?? 0);
  if (shown < before + 3) return null;
  const text = h('p', {}, `The hardest part of this ride points to about ${shown} W. Yours is set to ${before} W. Change it?`);
  const use = () => save({ ftp: shown }).then(() => {
    text.textContent = `Your FTP is now ${shown} W. Workouts follow it.`;
    buttons.remove();
  }, () => { text.textContent = 'The new FTP could not be saved. Set it under Workouts.'; });
  const buttons = h('div', { class: 'row' },
    h('button', { class: 'primary', onClick: () => void use() }, `Use ${shown} W`),
    h('button', { onClick: () => box.remove() }, `Keep ${before} W`));
  const box = resultBox('Your FTP may be higher', text, buttons);
  box.classList.add('ftp-suggestion');
  return box;
}

export function goalLine({ rides, settings }: App, ride: Ride): HTMLElement | null {
  const text = age(ride) < DAY ? goalText(rides, settings.ftp, settings.weeklyGoal) : null;
  return text ? h('p', {}, `Weekly goal: ${text}`) : null;
}

/** What each step of a workout asked for, against what was ridden. */
export function stepResults(steps: StepResult[], charts: RideCharts): HTMLElement {
  const asked = steps.filter((s) => s.asked !== null);
  const held = asked.filter((s) => onTarget(s.average, s.asked!) === 'good').length;
  const against = ({ asked: goal, average }: StepResult) => {
    if (goal === null) return h('td', {});
    const sign = average > goal ? '+' : average < goal ? '−' : '';
    return h('td', { class: onTarget(average, goal) }, `${sign}${Math.abs(average - goal)} W`);
  };
  const row = (s: StepResult) => h('tr', {},
    h('td', {}, s.label), h('td', {}, fmt.time(s.seconds)), h('td', {}, s.asked === null ? 'Your own effort' : `${s.asked} W`),
    h('td', {}, `${s.average} W`), against(s));
  return h('div', { class: 'traces step-results' },
    h('figure', {}, h('figcaption', {}, h('strong', {}, 'Planned and ridden power'),
      h('span', {}, asked.length ? `${held} of ${asked.length} steps within 5% of the target` : '')),
    charts.canvas('Power ridden in each step against its target', (v) => drawSteps(v, steps))),
    h('p', { class: 'small' },
      'Each bar is the power you rode and the white line is the target. Green is within 5%, orange below and blue above.'),
    h('details', { open: steps.length <= 8 }, h('summary', {}, 'Every step'),
      h('table', {}, tableHead('Step', 'Time', 'Planned', 'Ridden', 'Difference'), h('tbody', {}, ...steps.map(row)))));
}

type WorkoutRecord = NonNullable<Ride['workout']>;

/** What a workout or test did to your FTP. */
function ftpText({ test, ftpBefore: before, ftpAfter: after }: WorkoutRecord, demo: boolean): string {
  if (!test) return `Ridden with your FTP at ${before} W.`;
  if (after === undefined) return 'The test was not finished, so your FTP stays as it was.';
  if (demo) return `This try-out came to ${after} W. Your FTP has not been changed.`;
  return `FTP result: ${after} W (${before} W before the test).`;
}

export function workoutResult({ settings, save }: App, w: WorkoutRecord, demo: boolean): HTMLElement {
  const { ftpBefore: before, ftpAfter: after } = w;
  const cut = w.mainDone ? ', shortened' : ', not finished';
  const text = h('p', {}, ftpText(w, demo));
  const box = resultBox(`${w.name}${w.completed || after !== undefined ? '' : cut}`, text);
  // Offered only while the test's result is still the FTP in use.
  if (w.test && !demo && settings.ftp === after && after !== before) {
    text.append(' Your workouts now use it.');
    const undo = h('button', { onClick: () => void save({ ftp: before }).then(() => {
      text.textContent = `The test came to ${after} W. Your FTP is back at ${before} W.`;
      undo.remove();
    }) }, `Go back to ${before} W`);
    box.append(undo);
  }
  return box;
}
