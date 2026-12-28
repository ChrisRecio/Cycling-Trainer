import { adapt, settle } from '../../shared/adapt';
import {
  addDays, afterWorkout, layOut, nextRide, planOf, PLANS, putOff, rideKey, RIDES_A_WEEK, ridesThisWeek, tick, USUAL_WEEKDAYS,
  type Plan, type PlanProgress,
} from '../../shared/plans';
import { aroundRace, buildRacePlan, layOutRace, RACE_PLAN } from '../../shared/racePlan';
import { daysAgo, type Suggestion } from '../../shared/suggest';
import type { Workout } from '../../shared/workout';
import { LIBRARY } from '../../shared/workoutLibrary';
import { h } from '../ui/dom';
import { adjustmentCard, raceDate, raceFields, raceOutlook, type RaceForm } from '../ui/racePlan';
import { calendar } from './calendar';
import type { WorkoutsHost } from './host';
import { shortDay, today, usualLength, WEEKDAYS } from './words';

const ABOUT_RACE_PLAN = 'Give the date, and the weeks are built back from it: base, strength, race effort, then lighter weeks. '
  + 'If you miss rides or they turn out too hard, the app offers a changed plan.';
const ABOUT_TICKS = 'A ride is ticked off when you finish its workout on the trainer; you can also tick it yourself. '
  + 'Leave at least a day between hard rides, and take each week at your own pace. These are general plans, not advice made for you.';

/** The training plans: the one being followed, and the page of the one that is open. */
export class PlanPages {
  /** The plan whose page is open, instead of a workout. */
  openPlan: string | null = null;
  private progress: PlanProgress | null = null;
  /** Days ticked on the plan page but not used yet. */
  private weekdays: number[] | null = null;
  /** The week shown in the plan's calendar, counted from this one. */
  private weekShown = 0;
  /** A race being planned for, before its plan is started. */
  private readonly race: RaceForm = { name: '', date: '', kind: 'long' };

  constructor(private readonly host: WorkoutsHost, private readonly showWorkout: (id: string) => void) {}

  async load(): Promise<void> { this.progress = await window.api.plan(); }

  /** The race form is being filled in. */
  get editing(): boolean { return this.openPlan === RACE_PLAN && !this.progress?.race; }

  /** Every plan on offer, the one for a race first. */
  get all(): Plan[] { return [this.racePlan(), ...PLANS]; }

  get opened(): Plan | undefined { return this.all.find((p) => p.id === this.openPlan); }

  open(id: string): void {
    this.openPlan = id;
    this.weekdays = null;
    this.weekShown = 0;
    this.host.redraw();
  }

  /** Choose the page of the plan being followed. */
  openOwn(): void { this.openPlan = this.progress?.planId ?? null; this.weekShown = 0; }

  /** A real workout was ridden to its end, so the plan may move on. */
  async finished(workoutId: string, day: string): Promise<void> {
    if (this.progress) this.progress = await window.api.savePlan(afterWorkout(this.progress, workoutId, day));
  }

  /** An offer to change the plan after missed rides or rides that were too hard. */
  adjustment(): HTMLElement | null {
    const p = this.progress;
    const a = p && adapt(p, this.host.rides(), this.host.settings().ftp);
    return a && adjustmentCard(a, () => void this.follow(a.next), () => void this.follow(settle(p, a.cause)));
  }

  /** What to do on race day and just after it. */
  aroundRace(): Suggestion | null { return aroundRace(this.progress?.race, today()); }

  /** The next ride of the plan being followed, if there is one left. A race plan can begin weeks from now. */
  next(): { plan: string; week: number; workout: Workout; day?: string } | null {
    const next = this.progress && nextRide(this.progress, today());
    const { race } = this.progress ?? {};
    if (race && (race.start > addDays(today(), 7) || race.date <= today())) return null;
    const workout = next && LIBRARY.find((w) => w.id === next.workoutId);
    return workout ? { plan: planOf(this.progress)!.name, week: next!.week + 1, workout, day: this.progress!.days?.[next!.key] } : null;
  }

  /** Move the plan's next ride to tomorrow. */
  async putOffNext(): Promise<void> {
    const next = this.progress && nextRide(this.progress, today());
    if (next) await this.follow(putOff(this.progress!, next.key, addDays(today(), 1)));
  }

  status(p: Plan): string {
    const mine = this.mine(p);
    if (p.id === RACE_PLAN && !mine) return 'Built back from its date';
    const rides = p.weeks.reduce((n, w) => n + w.rides.length, 0);
    if (!mine) return `${p.weeks.length} weeks, ${rides} rides`;
    const next = nextRide(mine, today());
    return next ? `Week ${next.week + 1} of ${p.weeks.length}, ${mine.done.length} of ${rides} rides done` : 'Finished';
  }

  view(plan: Plan): HTMLElement {
    const mine = this.mine(plan);
    const p = mine ? planOf(mine)! : plan; // its weeks may have been changed
    const newRace = !mine && p.id === RACE_PLAN;
    const fresh = newRace ? this.newRacePlan() : null;
    const next = mine ? nextRide(mine, today()) : undefined;
    const weekdays = this.weekdays ?? mine?.weekdays ?? USUAL_WEEKDAYS;
    return h('section', { class: 'course-view' },
      h('div', { class: 'course-head' }, h('div', {}, h('h2', {}, p.name),
        h('p', {}, mine?.race ? `Race day is ${raceDate(mine.race.date)}.` : p.description))),
      newRace ? raceFields(this.race, () => this.host.redraw()) : null,
      newRace ? h('p', {}, raceOutlook(this.race, fresh, weekdays.length === RIDES_A_WEEK)) : null,
      h('div', { class: 'go' },
        ...(mine ? this.ownButtons(p, mine, next?.workoutId, weekdays) : [this.startButton(p, weekdays, fresh)])),
      mine ? this.adjustment() : null,
      mine?.days && next ? this.week(mine) : null,
      !mine || next ? this.dayPicker(mine, weekdays) : null,
      this.weeks(p, mine, fresh, next?.week),
      h('p', { class: 'small' }, ABOUT_TICKS));
  }

  /** How far the rider is with a plan, if it is the one being followed. */
  private mine(p: Plan): PlanProgress | null { return this.progress?.planId === p.id ? this.progress : null; }

  /** The plan for a race: the one being followed, or the one the form describes. */
  private racePlan(): Plan {
    const mine = this.progress?.race && planOf(this.progress);
    if (mine) return mine;
    const weeks = planOf(this.newRacePlan())?.weeks ?? [];
    return { id: RACE_PLAN, name: 'Plan for a race', description: ABOUT_RACE_PLAN, weeks };
  }

  private newRacePlan(): PlanProgress | null {
    const weekdays = this.weekdays ?? USUAL_WEEKDAYS;
    if (!this.race.date || weekdays.length !== RIDES_A_WEEK) return null;
    const now = new Date();
    const tested = this.host.rides().some((r) => !r.demo && r.workout?.ftpAfter !== undefined && daysAgo(r.startedAt, now) <= 28);
    return buildRacePlan(this.race, weekdays, today(), tested);
  }

  /** Follow a plan from here on, or none. */
  private async follow(p: PlanProgress | null): Promise<void> {
    try {
      this.progress = await window.api.savePlan(p);
    } catch (e) {
      this.host.notice(`The plan could not be saved: ${(e as Error).message}`);
    }
    this.host.redraw();
  }

  private startButton(p: Plan, weekdays: number[], fresh: PlanProgress | null): HTMLElement {
    const forRace = p.id === RACE_PLAN;
    const other = planOf(this.progress);
    const begin = () => this.follow(forRace ? fresh : layOut({ planId: p.id, done: [] }, weekdays, today()));
    const ask = () => this.host.confirm(
      `Leave "${other!.name}" and start "${p.name}"? Your place in it will be lost. Your rides stay.`, 'Start this plan', begin);
    return h('button', {
      class: 'primary large', disabled: weekdays.length !== RIDES_A_WEEK || (forRace && !fresh),
      onClick: () => { if (other && ridesThisWeek(this.progress!).length) ask(); else void begin(); },
    }, 'Start plan');
  }

  /** What can be done with the plan being followed. */
  private ownButtons(p: Plan, mine: PlanProgress, nextId: string | undefined, weekdays: number[]): (HTMLElement | null)[] {
    const next = LIBRARY.find((w) => w.id === nextId);
    const again = () => this.follow(layOut({ planId: p.id, done: [] }, weekdays, today()));
    const stop = () => this.host.confirm(
      `Stop "${p.name}"? Your place in it will be lost. Your rides stay.`, 'Stop plan', () => this.follow(null));
    return [
      next ? h('button', { class: 'primary large', onClick: () => this.showWorkout(next.id) }, `Next: ${next.name}`)
        : h('strong', {}, 'You have finished this plan.'),
      mine.race && mine.race.date < today() ? h('button', { onClick: () => void this.follow(null) }, 'Plan another race') : null,
      !next && !mine.race ? h('button', { onClick: () => void again() }, 'Start it again') : null,
      next || mine.race ? h('button', { class: 'danger', onClick: stop }, 'Stop plan') : null,
    ];
  }

  /** All weeks with their rides, to read through and tick off. */
  private weeks(p: Plan, mine: PlanProgress | null, fresh: PlanProgress | null, now: number | undefined): HTMLElement {
    const { ftp } = this.host.settings();
    const ride = (week: number, id: string, j: number) => {
      const w = LIBRARY.find((x) => x.id === id)!;
      const key = rideKey(week, j);
      const done = !!mine?.done.includes(key);
      const out = !!mine?.skipped?.includes(key);
      const day = (mine ?? fresh)?.days?.[key];
      return h('div', { class: done || out ? 'plan-ride done' : 'plan-ride' },
        h('button', { class: 'plain', onClick: () => this.showWorkout(id) }, h('strong', {}, w.name),
          h('span', {}, `${usualLength(w, ftp)}${out ? ', left out' : day ? `, ${shortDay(day)}` : ''}`)),
        mine ? h('label', { class: 'check' }, h('input', {
          type: 'checkbox', checked: done, 'aria-label': `Week ${week + 1}, ${w.name} done`,
          onChange: () => void this.follow(tick(mine, key, today())),
        }), 'Done') : null);
    };
    return h('div', { class: 'plan-weeks' }, ...p.weeks.map((week, i) =>
      h('div', { class: now === i ? 'plan-week now' : 'plan-week' },
        h('div', {}, h('strong', {}, `Week ${i + 1}`), h('span', {}, week.focus)),
        ...week.rides.map((id, j) => ride(i, id, j)))));
  }

  private week(mine: PlanProgress): HTMLElement {
    return calendar({
      progress: mine, today: today(), week: this.weekShown,
      turn: (by) => { this.weekShown += by; this.host.redraw(); },
      change: (next) => void this.follow(next),
      show: this.showWorkout,
    });
  }

  /** Seven boxes to say which days are for riding. */
  private dayPicker(mine: PlanProgress | null, weekdays: number[]): HTMLElement {
    const changed = !mine?.days || (this.weekdays && String(weekdays.toSorted()) !== String(mine.weekdays));
    const choose = (d: number) => {
      this.weekdays = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d];
      this.host.redraw();
    };
    const move = (from: PlanProgress) => {
      this.weekdays = null;
      void this.follow((from.race ? layOutRace : layOut)(from, weekdays, today()));
    };
    return h('div', { class: 'day-picker' },
      h('span', {}, 'Ride on'),
      ...WEEKDAYS.map((name, d) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: weekdays.includes(d), 'aria-label': name, onChange: () => choose(d) }), name.slice(0, 3))),
      weekdays.length !== RIDES_A_WEEK ? h('span', { class: 'small' }, `Choose ${RIDES_A_WEEK} days.`)
        : mine && changed ? h('button', { onClick: () => move(mine) },
          mine.days ? 'Move the rides to these days' : 'Put the rides on these days') : null);
  }
}
