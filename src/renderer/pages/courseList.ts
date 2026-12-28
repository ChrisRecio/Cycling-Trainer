import { Course } from '../../shared/course';
import { GROUPS } from '../../shared/courseOrder';
import { hasWords, recentCourses } from '../../shared/quickStart';
import { EASY, lapTime } from '../../shared/rideTime';
import { Roads } from '../../shared/roads';
import { fmt, h } from '../ui/dom';
import type { App } from './app';

const LAP_TIMES = [0, 30, 60, 90, 120];

export const roadsText = (r: Roads): string => `${fmt.distU(r.total)} of roads, ${r.file.network!.junctions.length} junctions`;

/** The routes to choose from, with the ways to find one and to add one. */
export class CourseList {
  /** What the list is narrowed to. `minutes` is the most a lap may take; 0 for any. */
  private readonly find = { words: '', minutes: 0 };

  constructor(private readonly app: App, private readonly add: { draw: () => void; importGpx: () => void }) {}

  showAll(): void { Object.assign(this.find, { words: '', minutes: 0 }); }

  view(chosen: Course): HTMLElement {
    const { app, find } = this;
    const recent = recentCourses(app.rides, app.courses);
    const groups: [string, Course[]][] = [
      ['Ridden lately', recent],
      ...GROUPS.map(([kind, title]): [string, Course[]] => [title, app.courses.filter((x) => x.file.kind === kind && !recent.includes(x))]),
    ];
    const shown = groups.filter(([, list]) => list.length)
      .map(([title, list]) => ({ title: h('h3', {}, title), items: list.map((x) => ({ x, el: this.item(x, x === chosen) })) }));
    const none = h('p', { class: 'small', role: 'status' }, 'No route fits. ',
      h('button', { onClick: () => { this.showAll(); app.render(); } }, 'Show all'));
    /** Hides what does not fit, without a redraw that would interrupt the typing. */
    const narrow = () => {
      for (const { title, items } of shown) {
        for (const { x, el } of items) el.hidden = !this.fits(x);
        title.hidden = items.every(({ el }) => el.hidden);
      }
      none.hidden = shown.some(({ title }) => !title.hidden);
    };
    narrow();
    return h('aside', { class: 'course-list' },
      h('div', { class: 'find' },
        h('input', { type: 'search', placeholder: 'Find a route', 'aria-label': 'Find a route', value: find.words,
          onInput: (e: Event) => { find.words = (e.target as HTMLInputElement).value; narrow(); },
          onKeydown: (e: KeyboardEvent) => {
            const first = e.key === 'Enter' && shown.flatMap(({ items }) => items).find(({ el }) => !el.hidden);
            if (first) this.open(first.x);
          } }),
        h('select', { 'aria-label': 'Time for a lap',
          onChange: (e: Event) => { find.minutes = Number((e.target as HTMLSelectElement).value); narrow(); } },
          ...LAP_TIMES.map((m) => h('option', { value: m, selected: m === find.minutes },
            m ? `Up to ${fmt.about(m * 60)} a lap` : 'Laps of any length')))),
      none,
      ...shown.flatMap(({ title, items }) => [title, ...items.map(({ el }) => el)]),
      h('h3', {}, 'Add a route'),
      h('button', { onClick: this.add.draw }, 'Draw a route…'),
      h('button', { onClick: this.add.importGpx }, 'Import a GPX route…'));
  }

  private fits(x: Course): boolean {
    const { words, minutes } = this.find;
    return hasWords(`${x.file.name} ${x.file.location}`, words)
      && (!minutes || x instanceof Roads || lapTime(this.app.settings, x) <= minutes * 60);
  }

  private open(x: Course): void {
    const { app } = this;
    app.choice.select(x);
    void app.save({ courseId: x.file.id });
    app.render();
  }

  private item(x: Course, on: boolean): HTMLElement {
    const { settings } = this.app;
    return h('button', { class: on ? 'course on' : 'course', onClick: () => this.open(x) },
      h('strong', {}, x.file.name),
      x instanceof Roads ? null : h('em', { title: `At ${Math.round(settings.ftp * EASY)} W` }, fmt.about(lapTime(settings, x))),
      h('span', {}, x.file.location),
      h('span', {}, x instanceof Roads ? roadsText(x)
        : `${fmt.distU(x.lapLength)}${x.maxLaps > 1 ? ' a lap' : ''}, ${fmt.height(x.gainPerLap)} up`));
  }
}
