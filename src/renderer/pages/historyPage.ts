import type { RideWithEfforts } from '../../shared/api';
import type { WeeklyGoal } from '../../shared/training';
import { fmt, h, tableHead } from '../ui/dom';
import { garminRide } from '../ui/garmin';
import { trainingView } from '../ui/training';
import type { App, Page } from './app';
import { partOf, partText } from './boards';
import { deleteRide, showFit } from './summary';

/** The Past rides tab: your training so far, and every ride. */
export class HistoryPage implements Page {
  constructor(private readonly app: App) {}

  view(): HTMLElement {
    const { rides, settings, save, render } = this.app;
    if (!rides.length) return h('p', { class: 'empty' }, 'Your rides will be listed here once you have finished one.');
    const setGoal = (weeklyGoal: WeeklyGoal) => void save({ weeklyGoal }).then(render);
    return h('div', { class: 'history-layout' },
      rides.some((r) => !r.demo) ? trainingView(rides, settings.ftp, settings.weeklyGoal, setGoal) : null,
      h('h2', {}, 'All rides'),
      h('table', {},
        tableHead('Date', 'Course', 'Distance', 'Time', 'Climbed', 'kJ', 'Avg watts', 'Avg bpm', ''),
        h('tbody', {}, ...rides.map((r) => this.row(r)))));
  }

  /** What was ridden: the course and the part of it, or the workout, and how a race ended. */
  private what(r: RideWithEfforts): string {
    const part = r.workout ? null : partOf(r, this.app.courses.find((c) => c.file.id === r.courseId));
    const raced = r.race?.results;
    return [
      r.workout?.name, r.courseName, part && partText(part),
        raced && `race: ${fmt.place(raced.findIndex((x) => x.you) + 1)} of ${raced.length}`,
    ].filter(Boolean).join(', ') + (r.demo ? ' (no trainer)' : '');
  }

  private row(r: RideWithEfforts): HTMLElement {
    const { app } = this;
    return h('tr', {},
      h('td', {}, fmt.date(r.startedAt)), h('td', {}, this.what(r)),
      h('td', {}, fmt.distU(r.distance)), h('td', {}, fmt.time(r.seconds)), h('td', {}, fmt.height(r.ascent)),
      h('td', {}, Math.round(r.kilojoules).toLocaleString()), h('td', {}, String(r.avgPower)),
        h('td', {}, r.avgHr ? String(r.avgHr) : '--'),
      h('td', { class: 'row' },
        h('button', { onClick: () => void app.openRide(r.id) }, 'Summary'),
        h('button', { onClick: () => showFit(r.id) }, 'Show FIT file'),
        garminRide(r, true),
        h('button', { class: 'danger', onClick: () => deleteRide(app, r, app.render) }, 'Delete')));
  }
}
