import type { Course } from '../../shared/course';
import type { Suggestion } from '../../shared/suggest';
import { FTP_RANGE, previewBlocks, type Workout } from '../../shared/workout';
import { LIBRARY, LIBRARY_GROUPS } from '../../shared/workoutLibrary';
import { drawWorkout } from '../ui/charts';
import { h, numberField } from '../ui/dom';
import { Builder, newWorkout } from './builder';
import type { WorkoutsHost } from './host';
import { PlanPages } from './planPage';
import { Reach } from './reach';
import { describe, STEP_NAMES, usualLength } from './words';

const ABOUT_TEST = 'The result is saved as your FTP, and every workout with percentage targets follows it. '
  + 'Stopping early leaves your FTP as it is.';
const ABOUT_WORKOUT = 'The trainer holds the target power whatever your gear or cadence. '
  + 'The road and scenery still go by at the speed your power earns.';

/** The Workouts tab: the library, one workout's details, the training plans and the builder. */
export class WorkoutsTab {
  private own: Workout[] = [];
  private selected = LIBRARY[0].id;
  private draft: Workout | null = null;
  private readonly unfolded = new Set<string>();
  private readonly reach = new Reach();
  private readonly plans: PlanPages;

  constructor(private readonly host: WorkoutsHost) { this.plans = new PlanPages(host, (id) => this.show(id)); }

  /** The builder and the race form keep their own fields up to date, so a sensor event must not replace it mid-typing. */
  get editing(): boolean { return this.draft !== null || this.plans.editing; }

  async load(): Promise<void> {
    this.own = await window.api.workouts();
    await this.plans.load();
  }

  finished(workoutId: string, day: string): Promise<void> { return this.plans.finished(workoutId, day); }
  adjustment(): HTMLElement | null { return this.plans.adjustment(); }
  aroundRace(): Suggestion | null { return this.plans.aroundRace(); }
  nextInPlan(): ReturnType<PlanPages['next']> { return this.plans.next(); }
  putOffNext(): Promise<void> { return this.plans.putOffNext(); }

  /** Choose the page of the plan being followed. */
  showPlan(): void { this.plans.openOwn(); this.draft = null; }

  /** Choose what the tab shows, without drawing it yet. */
  open(workoutId: string): void { this.selected = workoutId; this.plans.openPlan = null; this.draft = null; }

  /** Where to ride a workout: the chosen course, or the first one that is long enough. */
  courseFor(w: Workout): Course | null {
    return [this.host.course(), ...this.host.courses()].find((c) => this.fits(c, w)) ?? null;
  }

  view(): HTMLElement {
    if (this.draft) return this.builder(this.draft);
    const plan = this.plans.opened;
    const w = [...LIBRARY, ...this.own].find((x) => x.id === this.selected) ?? LIBRARY[0];
    return h('div', { class: 'ride-layout' },
      this.sidebar(plan ? null : w, plan?.id),
      plan ? this.plans.view(plan) : this.details(w));
  }

  private show(workoutId: string): void { this.open(workoutId); this.host.redraw(); }
  private edit(w: Workout | null): void { this.draft = w; this.host.redraw(); }
  private fits(c: Course, w: Workout): boolean { return this.reach.fits(c, w, this.host.settings()); }

  private sidebar(chosen: Workout | null, planId: string | undefined): HTMLElement {
    const { ftp } = this.host.settings();
    const button = (on: boolean, onClick: () => void, name: string, about: string) =>
      h('button', { class: on ? 'course on' : 'course', onClick }, h('strong', {}, name), h('span', {}, about));
    const item = (x: Workout) =>
      button(x === chosen, () => this.show(x.id), x.name, `${x.test === 'ramp' ? 'About ' : ''}${usualLength(x, ftp)}`);
    return h('aside', { class: 'course-list' },
      h('button', { onClick: () => this.edit(newWorkout()) }, 'Build a workout…'),
      h('button', { onClick: () => void this.importFiles() }, 'Import workouts…'),
      h('h3', {}, 'Training plans'),
      ...this.plans.all.map((p) => button(p.id === planId, () => this.plans.open(p.id), p.name, this.plans.status(p))),
      ...(this.own.length ? [h('h3', {}, 'My workouts'), ...this.own.map(item)] : []),
      h('h3', {}, 'Library'),
      ...LIBRARY_GROUPS.map((g) => {
        const list = h('details', {
          open: this.unfolded.has(g.name) || (!!chosen && g.workouts.includes(chosen)),
          onToggle: () => { if (list.open) this.unfolded.add(g.name); else this.unfolded.delete(g.name); },
        }, h('summary', {}, h('strong', {}, g.name), h('span', {}, String(g.workouts.length))), ...g.workouts.map(item));
        return list;
      }));
  }

  private details(w: Workout): HTMLElement {
    const { host } = this;
    const { ftp } = host.settings();
    const chart = h('canvas', { class: 'workout-chart', role: 'img', 'aria-label': `Power over time for ${w.name}` });
    host.whenShown(() => drawWorkout(chart, previewBlocks(w, ftp), ftp));
    const saveFtp = (v: number) => void host.saveFtp(Math.round(v)).then(() => host.redraw());
    return h('section', { class: 'course-view' },
      h('div', { class: 'course-head' },
        h('div', {}, h('h2', {}, w.name), w.description ? h('p', {}, w.description) : null),
        h('div', { class: 'ftp-field' }, numberField('Your FTP (watts)', ftp, FTP_RANGE.min, FTP_RANGE.max, saveFtp))),
      chart,
      h('ol', { class: 'workout-steps' }, ...w.steps.map((s) => h('li', {},
        h('strong', {}, s.kind === 'free' ? s.label ?? STEP_NAMES.free : STEP_NAMES[s.kind]), h('span', {}, describe(s, ftp))))),
      h('div', { class: 'options' }, h('label', {}, 'Ride it on', this.courseMenu(w))),
      h('div', { class: 'go' }, ...this.buttons(w), host.trainerHint()),
      this.fits(host.course(), w) ? null
        : h('p', { class: 'status lost' }, 'This route is too short for the workout. Choose a longer one.'),
      h('p', { class: 'small' }, w.test ? ABOUT_TEST : ABOUT_WORKOUT));
  }

  private courseMenu(w: Workout): HTMLElement {
    const { host } = this;
    const menu = h('select', { onChange: () => { host.selectCourse(host.courses()[Number(menu.value)]); host.redraw(); } },
      ...host.courses().map((c, i) => {
        const selected = c === host.course();
        return h('option', { value: i, selected, disabled: !selected && !this.fits(c, w) }, c.file.name);
      }));
    return menu;
  }

  private buttons(w: Workout): (HTMLElement | null)[] {
    const { host } = this;
    const mine = this.own.includes(w);
    const fits = this.fits(host.course(), w);
    const copy = () => (mine ? structuredClone(w)
      : { ...structuredClone(w), id: `workout-${Date.now()}`, name: `${w.name} (my version)` });
    const remove = async () => {
      await window.api.deleteWorkout(w.id);
      await this.load();
      host.redraw();
    };
    const ask = () => host.confirm(`Delete “${w.name}”?`, 'Delete workout', remove);
    return [
      h('button', { class: 'primary large', disabled: !host.trainerReady() || !fits, onClick: () => host.start(w, false) },
        w.test ? 'Start test' : 'Start workout'),
      h('button', { disabled: !fits, onClick: () => host.start(w, true) }, 'Try without a trainer'),
      w.test ? null : h('button', { onClick: () => this.edit(copy()) }, mine ? 'Edit' : 'Copy and edit'),
      mine ? h('button', { class: 'danger', onClick: ask }, 'Delete') : null,
    ];
  }

  private async importFiles(): Promise<void> {
    const { added, errors } = await window.api.importWorkouts();
    if (added.length) {
      await this.load();
      this.show(added[0].id);
    }
    if (errors.length) {
      const good = added.length ? `${added.length} imported. ` : '';
      const more = errors.length > 5 ? ` And ${errors.length - 5} more.` : '';
      this.host.notice(`${good}These could not be read: ${errors.slice(0, 5).join(' ')}${more}`);
    }
  }

  private builder(w: Workout): HTMLElement {
    const { host } = this;
    return new Builder(w, {
      ftp: host.settings().ftp, redraw: () => host.redraw(), whenShown: (fn) => host.whenShown(fn),
      save: (x) => void this.save(x), cancel: () => this.edit(null),
    }).view();
  }

  private async save(w: Workout): Promise<void> {
    try {
      const saved = await window.api.saveWorkout(w);
      await this.load();
      this.selected = saved.id;
      this.edit(null);
    } catch (e) {
      this.host.notice(`The workout could not be saved: ${(e as Error).message}`);
    }
  }
}
