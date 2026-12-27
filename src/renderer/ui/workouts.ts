import type { Course } from '../../shared/course';
import { stepSpeed, type RiderBody } from '../../shared/physics';
import {
  blocksOf, FTP_RANGE, lengthOf, MAX_STEPS, previewBlocks, STEP_SECONDS, TARGET_RANGE, wattsOf, type Block, type Step, type Target, type Workout,
} from '../../shared/workout';
import {
  addDays, afterWorkout, tick, dateOf, dayOf, layOut, mondayOf, moveRide, nextRide, planOf, PLANS, putOff, rideKey, RIDES_A_WEEK, ridesMissed, ridesThisWeek, USUAL_WEEKDAYS,
  type Plan, type PlanProgress,
} from '../../shared/plans';
import { adapt, settle } from '../../shared/adapt';
import { aroundRace, buildRacePlan, layOutRace, RACE_PLAN } from '../../shared/racePlan';
import { daysAgo, type SuggestRide, type Suggestion } from '../../shared/suggest';
import { LIBRARY, LIBRARY_GROUPS } from '../../shared/workoutLibrary';
import { drawWorkout } from './charts';
import { fmt, h, numberField, numberInput } from './dom';
import { adjustmentCard, raceDate, raceFields, raceOutlook, type RaceForm } from './racePlan';

export interface WorkoutsHost {
  settings(): RiderBody & { ftp: number };
  saveFtp(ftp: number): Promise<void>;
  rides(): SuggestRide[];
  courses(): Course[];
  course(): Course;
  selectCourse(c: Course): void;
  /** A trainer is set up. It may still be asleep. */
  trainerReady(): boolean;
  /** What is missing before a ride with the trainer can start. */
  trainerHint(): HTMLElement | null;
  start(workout: Workout, demo: boolean): void;
  redraw(): void;
  whenShown(fn: () => void): void;
  confirm(text: string, label: string, act: () => Promise<void>): void;
  notice(text: string): void;
}

const STEP_NAMES: Record<Step['kind'], string> = {
  warmup: 'Warm-up', change: 'Ramp', steady: 'Steady', intervals: 'Intervals', cooldown: 'Cool-down', free: 'Free riding', ramp: 'Ramp',
};
const pct = (value: number): Target => ({ unit: 'ftp', value });
const NEW_STEP: Partial<Record<Step['kind'], () => Step>> = {
  warmup: () => ({ kind: 'warmup', seconds: 600, from: pct(45), to: pct(75) }),
  steady: () => ({ kind: 'steady', seconds: 600, target: pct(75) }),
  intervals: () => ({ kind: 'intervals', repeat: 5, on: { seconds: 180, target: pct(110) }, off: { seconds: 180, target: pct(50) } }),
  change: () => ({ kind: 'change', seconds: 300, from: pct(60), to: pct(100) }),
  cooldown: () => ({ kind: 'cooldown', seconds: 480, from: pct(60), to: pct(40) }),
  free: () => ({ kind: 'free', seconds: 300 }),
};

const duration = (s: number) => {
  const [m, rest] = [Math.floor(s / 60), s % 60];
  return [m ? `${m} min` : '', rest ? `${rest} s` : ''].filter(Boolean).join(' ') || '0 s';
};

const today = () => dayOf(new Date());
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const shortDay = (day: string) => dateOf(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** The Workouts tab: the library, one workout's details, and the builder. */
export class WorkoutsTab {
  private own: Workout[] = [];
  private selected = LIBRARY[0].id;
  /** The plan whose page is open, instead of a workout. */
  private openPlan: string | null = null;
  private progress: PlanProgress | null = null;
  private draft: Workout | null = null;
  /** Days ticked on the plan page but not used yet. */
  private weekdays: number[] | null = null;
  /** The week shown in the plan's calendar, counted from this one. */
  private weekShown = 0;
  /** A race being planned for, before its plan is started. */
  private race: RaceForm = { name: '', date: '', kind: 'long' };
  private readonly unfolded = new Set<string>();
  private reach = new Map<string, number>();

  constructor(private readonly host: WorkoutsHost) {}

  /** The builder and the race form keep their own fields up to date, so a sensor event must not replace it mid-typing. */
  get editing(): boolean { return this.draft !== null || (this.openPlan === RACE_PLAN && !this.progress?.race); }

  async load(): Promise<void> {
    this.own = await window.api.workouts();
    this.progress = await window.api.plan();
  }

  /** A real workout was ridden to its end, so the plan may move on. */
  async finished(workoutId: string, day: string): Promise<void> {
    if (this.progress) this.progress = await window.api.savePlan(afterWorkout(this.progress, workoutId, day));
  }

  /** An offer to change the plan after missed rides or rides that were too hard. */
  adjustment(): HTMLElement | null {
    const p = this.progress;
    const a = p && adapt(p, this.host.rides(), this.host.settings().ftp);
    return a && adjustmentCard(a, () => void this.setProgress(a.next), () => void this.setProgress(settle(p, a.cause)));
  }

  /** What to do on race day and just after it. */
  aroundRace(): Suggestion | null { return aroundRace(this.progress?.race, today()); }

  /** The next ride of the plan being followed, if there is one left. A race plan can begin weeks from now. */
  nextInPlan(): { plan: string; week: number; workout: Workout; day?: string } | null {
    const next = this.progress && nextRide(this.progress, today());
    const { race } = this.progress ?? {};
    if (race && (race.start > addDays(today(), 7) || race.date <= today())) return null;
    const workout = next && LIBRARY.find((w) => w.id === next.workoutId);
    return workout ? { plan: planOf(this.progress)!.name, week: next!.week + 1, workout, day: this.progress!.days?.[next!.key] } : null;
  }

  /** Move the plan's next ride to tomorrow. */
  async putOffNext(): Promise<void> {
    const next = this.progress && nextRide(this.progress, today());
    if (next) await this.setProgress(putOff(this.progress!, next.key, addDays(today(), 1)));
  }

  /** Choose the page of the plan being followed. */
  showPlan(): void { this.openPlan = this.progress?.planId ?? null; this.weekShown = 0; this.draft = null; }

  /** Choose what the tab shows, without drawing it yet. */
  open(workoutId: string): void { this.selected = workoutId; this.openPlan = null; this.draft = null; }

  private show(workoutId: string): void { this.open(workoutId); this.host.redraw(); }

  private all(): Workout[] { return [...LIBRARY, ...this.own]; }
  private current(): Workout { return this.all().find((w) => w.id === this.selected) ?? LIBRARY[0]; }

  /** Where to ride a workout: the chosen course, or the first one that is long enough. */
  courseFor(w: Workout): Course | null {
    return [this.host.course(), ...this.host.courses()].find((c) => this.fits(c, w)) ?? null;
  }

  view(): HTMLElement { return this.draft ? this.builder(this.draft) : this.library(); }

  /* ---------- library ---------- */

  private library(): HTMLElement {
    const { host } = this;
    const { ftp } = host.settings();
    const w = this.current();
    const plan = this.openPlan === RACE_PLAN ? this.racePlan() : PLANS.find((p) => p.id === this.openPlan);
    const item = (x: Workout) => h('button', {
      class: x === w && !plan ? 'course on' : 'course', onClick: () => this.show(x.id),
    }, h('strong', {}, x.name), h('span', {}, `${x.test === 'ramp' ? 'About ' : ''}${duration(this.rounded(x, ftp))}`));
    const group = (title: string, list: Workout[]) => [h('h3', {}, title), ...list.map(item)];

    const sidebar = h('aside', { class: 'course-list' },
      h('button', { onClick: () => this.edit({ id: `workout-${Date.now()}`, name: '', description: '', steps: [NEW_STEP.warmup!(), NEW_STEP.intervals!(), NEW_STEP.cooldown!()] }) }, 'Build a workout…'),
      h('button', { onClick: () => void this.importFiles() }, 'Import workouts…'),
      h('h3', {}, 'Training plans'), ...[this.racePlan(), ...PLANS].map((p) => h('button', {
        class: p.id === plan?.id ? 'course on' : 'course', onClick: () => { this.openPlan = p.id; this.weekdays = null; this.weekShown = 0; host.redraw(); },
      }, h('strong', {}, p.name), h('span', {}, this.planStatus(p)))),
      ...(this.own.length ? group('My workouts', this.own) : []),
      h('h3', {}, 'Library'),
      ...LIBRARY_GROUPS.map((g) => {
        const list = h('details', { open: this.unfolded.has(g.name) || (!plan && g.workouts.includes(w)), onToggle: () => {
          if (list.open) this.unfolded.add(g.name); else this.unfolded.delete(g.name);
        } }, h('summary', {}, h('strong', {}, g.name), h('span', {}, String(g.workouts.length))), ...g.workouts.map(item));
        return list;
      }));
    if (plan) return h('div', { class: 'ride-layout' }, sidebar, this.planPage(plan));

    const blocks = previewBlocks(w, ftp);
    const chart = h('canvas', { class: 'workout-chart', role: 'img', 'aria-label': `Power over time for ${w.name}` });
    host.whenShown(() => drawWorkout(chart, blocks, ftp));
    const isOwn = this.own.includes(w);
    const course = host.course();
    const fits = this.fits(course, w);
    const ready = host.trainerReady();

    return h('div', { class: 'ride-layout' },
      sidebar,
      h('section', { class: 'course-view' },
        h('div', { class: 'course-head' },
          h('div', {}, h('h2', {}, w.name), w.description ? h('p', {}, w.description) : null),
          h('div', { class: 'ftp-field' }, numberField('Your FTP (watts)', ftp, FTP_RANGE.min, FTP_RANGE.max, (v) => void host.saveFtp(Math.round(v)).then(() => host.redraw())))),
        chart,
        h('ol', { class: 'workout-steps' }, ...w.steps.map((s) => h('li', {}, h('strong', {}, s.kind === 'free' ? s.label ?? STEP_NAMES.free : STEP_NAMES[s.kind]), h('span', {}, describe(s, ftp))))),
        h('div', { class: 'options' },
          h('label', {}, 'Ride it on', h('select', { onChange: (e: Event) => { host.selectCourse(host.courses()[Number((e.target as HTMLSelectElement).value)]); host.redraw(); } },
            ...host.courses().map((c, i) => h('option', { value: i, selected: c === course, disabled: c !== course && !this.fits(c, w) }, c.file.name))))),
        h('div', { class: 'go' },
          h('button', { class: 'primary large', disabled: !ready || !fits, onClick: () => host.start(w, false) }, w.test ? 'Start test' : 'Start workout'),
          h('button', { disabled: !fits, onClick: () => host.start(w, true) }, 'Try without a trainer'),
          w.test ? null : h('button', { onClick: () => this.edit(isOwn ? structuredClone(w)
            : { ...structuredClone(w), id: `workout-${Date.now()}`, name: `${w.name} (my version)` }) }, isOwn ? 'Edit' : 'Copy and edit'),
          isOwn ? h('button', { class: 'danger', onClick: () => host.confirm(`Delete “${w.name}”?`, 'Delete workout', async () => {
            await window.api.deleteWorkout(w.id);
            await this.load();
            host.redraw();
          }) }, 'Delete') : null,
          host.trainerHint()),
        !fits ? h('p', { class: 'status lost' }, 'This route is too short for the workout. Choose a longer one.') : null,
        h('p', { class: 'small' }, w.test
          ? 'The result is saved as your FTP, and every workout with percentage targets follows it. Stopping early leaves your FTP as it is.'
          : 'The trainer holds the target power whatever your gear or cadence. The road and scenery still go by at the speed your power earns.')));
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

  /* ---------- plans ---------- */

  private isMine(p: Plan): boolean { return this.progress?.planId === p.id; }

  /** The plan for a race: the one being followed, or the one the form describes. */
  private racePlan(): Plan {
    const mine = this.progress?.race ? planOf(this.progress) : null;
    const preview = mine ? null : planOf(this.newRacePlan());
    return mine ?? { id: RACE_PLAN, name: 'Plan for a race', description: 'Give the date, and the weeks are built back from it: base, strength, race effort, then lighter weeks. If you miss rides or they turn out too hard, the app offers a changed plan.', weeks: preview?.weeks ?? [] };
  }

  private newRacePlan(): PlanProgress | null {
    const weekdays = this.weekdays ?? USUAL_WEEKDAYS;
    if (!this.race.date || weekdays.length !== RIDES_A_WEEK) return null;
    const now = new Date();
    const tested = this.host.rides().some((r) => !r.demo && r.workout?.ftpAfter !== undefined && daysAgo(r.startedAt, now) <= 28);
    return buildRacePlan(this.race, weekdays, today(), tested);
  }

  private planStatus(p: Plan): string {
    if (p.id === RACE_PLAN && !this.isMine(p)) return 'Built back from its date';
    const rides = p.weeks.reduce((n, w) => n + w.rides.length, 0);
    if (!this.isMine(p)) return `${p.weeks.length} weeks, ${rides} rides`;
    const next = nextRide(this.progress!, today());
    return next ? `Week ${next.week + 1} of ${p.weeks.length}, ${this.progress!.done.length} of ${rides} rides done` : 'Finished';
  }

  private async setProgress(p: PlanProgress | null): Promise<void> {
    try { this.progress = await window.api.savePlan(p); } catch (e) { this.host.notice(`The plan could not be saved: ${(e as Error).message}`); }
    this.host.redraw();
  }

  private planPage(p: Plan): HTMLElement {
    const { host } = this;
    const { ftp } = host.settings();
    const mine = this.isMine(p) ? this.progress : null;
    if (mine) p = planOf(mine)!; // its weeks may have been changed
    const forRace = p.id === RACE_PLAN;
    const fresh = forRace && !mine ? this.newRacePlan() : null;
    const next = mine ? nextRide(mine, today()) : undefined;
    const weekdays = this.weekdays ?? mine?.weekdays ?? USUAL_WEEKDAYS;
    const other = mine ? null : planOf(this.progress);
    const begin = () => this.setProgress(forRace ? fresh : layOut({ planId: p.id, done: [] }, weekdays, today()));
    const start = h('button', { class: 'primary large', disabled: weekdays.length !== RIDES_A_WEEK || (forRace && !fresh), onClick: () => (other && ridesThisWeek(this.progress!).length
      ? host.confirm(`Leave "${other.name}" and start "${p.name}"? Your place in it will be lost. Your rides stay.`, 'Start this plan', begin) : void begin()) }, 'Start plan');
    const stop = h('button', { class: 'danger', onClick: () => host.confirm(`Stop "${p.name}"? Your place in it will be lost. Your rides stay.`, 'Stop plan', () => this.setProgress(null)) }, 'Stop plan');
    const nextUp = next && LIBRARY.find((w) => w.id === next.workoutId);
    return h('section', { class: 'course-view' },
      h('div', { class: 'course-head' }, h('div', {}, h('h2', {}, p.name), h('p', {}, mine?.race ? `Race day is ${raceDate(mine.race.date)}.` : p.description))),
      forRace && !mine ? raceFields(this.race, () => host.redraw()) : null,
      forRace && !mine ? h('p', {}, raceOutlook(this.race, fresh, weekdays.length === RIDES_A_WEEK)) : null,
      h('div', { class: 'go' },
        !mine ? start : nextUp ? h('button', { class: 'primary large', onClick: () => this.show(nextUp.id) }, `Next: ${nextUp.name}`) : h('strong', {}, 'You have finished this plan.'),
        mine?.race && mine.race.date < today() ? h('button', { onClick: () => void this.setProgress(null) }, 'Plan another race') : null,
        mine && !nextUp && !forRace ? h('button', { onClick: () => void begin() }, 'Start it again') : null,
        mine && (nextUp || forRace) ? stop : null),
      mine ? this.adjustment() : null,
      mine?.days && nextUp ? this.calendar(mine) : null,
      !mine || nextUp ? this.dayPicker(mine, weekdays) : null,
      h('div', { class: 'plan-weeks' }, ...p.weeks.map((week, i) => h('div', { class: next?.week === i ? 'plan-week now' : 'plan-week' },
        h('div', {}, h('strong', {}, `Week ${i + 1}`), h('span', {}, week.focus)),
        ...week.rides.map((id, j) => {
          const w = LIBRARY.find((x) => x.id === id)!;
          const key = rideKey(i, j);
          const done = !!mine?.done.includes(key);
          const out = !!mine?.skipped?.includes(key);
          const day = (mine ?? fresh)?.days?.[key];
          return h('div', { class: done || out ? 'plan-ride done' : 'plan-ride' },
            h('button', { class: 'plain', onClick: () => this.show(id) }, h('strong', {}, w.name), h('span', {}, `${duration(this.rounded(w, ftp))}${out ? ', left out' : day ? `, ${shortDay(day)}` : ''}`)),
            mine ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: done, 'aria-label': `Week ${i + 1}, ${w.name} done`,
              onChange: () => void this.setProgress(tick(mine, key, today())) }), 'Done') : null);
        })))),
      h('p', { class: 'small' }, 'A ride is ticked off when you finish its workout on the trainer; you can also tick it yourself. Leave at least a day between hard rides, and take each week at your own pace. These are general plans, not advice made for you.'));
  }

  /** Seven boxes to say which days are for riding. */
  private dayPicker(mine: PlanProgress | null, weekdays: number[]): HTMLElement {
    const { host } = this;
    const enough = weekdays.length === RIDES_A_WEEK;
    const changed = !mine?.days || (this.weekdays && String([...weekdays].sort()) !== String(mine.weekdays));
    return h('div', { class: 'day-picker' },
      h('span', {}, 'Ride on'),
      ...WEEKDAYS.map((name, d) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: weekdays.includes(d), 'aria-label': name, onChange: () => {
        this.weekdays = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d];
        host.redraw();
      } }), name.slice(0, 3))),
      !enough ? h('span', { class: 'small' }, `Choose ${RIDES_A_WEEK} days.`)
        : mine && changed ? h('button', { onClick: () => {
          this.weekdays = null;
          void this.setProgress((mine.race ? layOutRace : layOut)(mine, weekdays, today()));
        } }, mine.days ? 'Move the rides to these days' : 'Put the rides on these days') : null);
  }

  /** One week of the plan, day by day. Rides can be dragged, or moved with their arrows. */
  private calendar(p: PlanProgress): HTMLElement {
    const now = today();
    const monday = addDays(mondayOf(now), this.weekShown * 7);
    const all = planOf(p)!.weeks.flatMap((w, i) => w.rides.map((id, j) => ({ key: rideKey(i, j), workout: LIBRARY.find((x) => x.id === id)! })))
      .filter((r) => !p.skipped?.includes(r.key));
    const missed = ridesMissed(p, now).length;
    const turn = (by: number) => { this.weekShown += by; this.host.redraw(); };
    const move = (key: string, day: string) => void this.setProgress(moveRide(p, key, day));
    const card = ({ key, workout }: (typeof all)[number], day: string) => {
      const done = p.done.includes(key);
      return h('div', {
        class: done ? 'day-ride done' : day < now ? 'day-ride missed' : 'day-ride', draggable: done ? 'false' : 'true',
        onDragstart: (e: DragEvent) => e.dataTransfer!.setData('text/plain', key),
      },
      h('button', { class: 'plain', onClick: () => this.show(workout.id) }, workout.name),
      done ? h('span', {}, 'Done') : h('span', { class: 'row' },
        h('button', { disabled: day <= now, title: 'A day earlier', 'aria-label': `${workout.name}, a day earlier`, onClick: () => move(key, addDays(day, -1)) }, '←'),
        h('button', { disabled: !!p.race && addDays(day, 1) >= p.race.date, title: 'A day later', 'aria-label': `${workout.name}, a day later`, onClick: () => move(key, day < now ? now : addDays(day, 1)) }, '→')));
    };
    return h('div', { class: 'calendar' },
      h('div', { class: 'calendar-head' },
        h('button', { 'aria-label': 'The week before', onClick: () => turn(-1) }, '‹'),
        h('strong', {}, this.weekShown === 0 ? 'This week' : this.weekShown === 1 ? 'Next week' : `Week of ${shortDay(monday)}`),
        h('button', { 'aria-label': 'The week after', onClick: () => turn(1) }, '›'),
        missed && !p.race ? h('span', { class: 'missed-note' }, `${missed === 1 ? '1 ride was' : `${missed} rides were`} not ridden.`,
          h('button', { onClick: () => void this.setProgress(layOut(p, p.weekdays ?? USUAL_WEEKDAYS, now)) }, 'Carry on from today')) : null),
      h('div', { class: 'days' }, ...WEEKDAYS.map((name, d) => {
        const day = addDays(monday, d);
        const open = day >= now && !(p.race && day >= p.race.date);
        const box: HTMLElement = h('div', {
          class: day === now ? 'day now' : 'day', 'aria-label': shortDay(day), role: 'group',
          onDragover: (e: DragEvent) => { if (open) { e.preventDefault(); box.classList.add('over'); } },
          onDragleave: () => box.classList.remove('over'),
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            const key = e.dataTransfer!.getData('text/plain');
            if (open && all.some((r) => r.key === key) && !p.done.includes(key)) move(key, day);
          },
        }, h('span', {}, `${name.slice(0, 3)} ${dateOf(day).getDate()}`), p.race?.date === day ? h('strong', { class: 'race-day' }, p.race.name || 'Race day') : null, ...all.filter((r) => p.days![r.key] === day).map((r) => card(r, day)));
        return box;
      })));
  }

  /** The ramp test has no fixed length, so its estimate is rounded to minutes like the others. */
  private rounded(w: Workout, ftp: number): number { return Math.round(lengthOf(previewBlocks(w, ftp)) / 60) * 60 || lengthOf(previewBlocks(w, ftp)); }

  /** Whether the course is long enough for the whole workout, ridden from its start. */
  private fits(c: Course, w: Workout): boolean {
    const { ftp, riderKg, bikeKg, cda, crr } = this.host.settings();
    const blocks: Block[] = previewBlocks(w, ftp);
    const total = lengthOf(blocks);
    if (c.endless) return true;
    const finish = c.lapLength * c.maxLaps;
    if (finish > total * 20) return true; // no one averages 72 km/h
    const key = JSON.stringify([c.file.id, w, ftp, riderKg, bikeKg, cda, crr]);
    let d = this.reach.get(key);
    if (d === undefined) {
      d = 0;
      let v = 0;
      let i = 0;
      for (let t = 0; t < total && d < finish; t++) {
        while (blocks[i].end <= t) i++;
        const power = Math.max(blocks[i].from ?? ftp * 1.2, blocks[i].to ?? ftp * 1.2);
        v = stepSpeed({ riderKg, bikeKg, cda, crr }, { speed: v, power, grade: c.gradeAt(d), elevation: c.elevation(d), maxSpeed: c.safeSpeedAt(d), draft: 0.75 }, 1);
        d += v;
      }
      this.reach.set(key, d);
    }
    return d < finish;
  }

  /* ---------- builder ---------- */

  private edit(w: Workout): void { this.draft = w; this.host.redraw(); }

  private builder(w: Workout): HTMLElement {
    const { host } = this;
    const { ftp } = host.settings();
    const chart = h('canvas', { class: 'workout-chart', role: 'img', 'aria-label': 'Power over time' });
    const total = h('output', {});
    const watts: (() => void)[] = [];
    const paint = () => {
      const blocks = blocksOf(w, ftp);
      drawWorkout(chart, blocks, ftp);
      total.textContent = duration(lengthOf(blocks));
      for (const f of watts) f();
    };
    host.whenShown(paint);

    const time = (label: string, get: () => number, set: (s: number) => void, lowest: number = STEP_SECONDS.min) => {
      const update = () => {
        const s = Math.min(STEP_SECONDS.max, Math.max(lowest, Number(m.value) * 60 + Number(sec.value)));
        m.value = String(Math.floor(s / 60));
        sec.value = String(s % 60);
        set(s);
        paint();
      };
      const m = numberInput(Math.floor(get() / 60), 0, STEP_SECONDS.max / 60, update, { 'aria-label': `${label}, minutes` });
      const sec = numberInput(get() % 60, 0, 59, update, { 'aria-label': `${label}, seconds` });
      return h('span', { class: 'field' }, m, 'min', sec, 's');
    };
    const power = (label: string, t: Target) => {
      const shown = h('span', { class: 'small watts' });
      watts.push(() => { shown.textContent = t.unit === 'ftp' ? `= ${wattsOf(t, ftp)} W` : `= ${Math.round((t.value / ftp) * 100)}%`; });
      const value = numberInput(t.value, TARGET_RANGE[t.unit].min, TARGET_RANGE[t.unit].max, (v) => { t.value = Math.round(v); paint(); }, { 'aria-label': label });
      const unit = h('select', { 'aria-label': `${label}, unit`, onChange: () => {
        // Keep the same effort when switching, so nothing jumps.
        const next = unit.value as Target['unit'];
        const { min, max } = TARGET_RANGE[next];
        const same = next === 'watts' ? wattsOf(t, ftp) : Math.round((t.value / ftp) * 100);
        t.unit = next;
        t.value = Math.min(max, Math.max(min, same));
        value.min = String(min);
        value.max = String(max);
        host.redraw();
      } }, h('option', { value: 'ftp', selected: t.unit === 'ftp' }, '% of FTP'), h('option', { value: 'watts', selected: t.unit === 'watts' }, 'watts'));
      return h('span', { class: 'field' }, value, unit, shown);
    };

    const fields = (s: Step): (Node | string)[] => {
      const seconds = (o: { seconds: number }, label = 'Time', lowest?: number) => time(label, () => o.seconds, (v) => { o.seconds = v; }, lowest);
      switch (s.kind) {
        case 'warmup': case 'cooldown': case 'change': return [seconds(s), h('span', { class: 'field' }, 'from', power('Starting power', s.from)), h('span', { class: 'field' }, 'to', power('Final power', s.to))];
        case 'steady': return [seconds(s), 'at', power('Power', s.target)];
        case 'intervals': return [
          h('span', { class: 'field' }, numberInput(s.repeat, 1, 50, (v) => { s.repeat = Math.round(v); paint(); }, { 'aria-label': 'Repeats' }), 'times'),
          h('span', { class: 'pair' }, 'Work', seconds(s.on, 'Work time'), 'at', power('Work power', s.on.target)),
          h('span', { class: 'pair' }, 'Rest', seconds(s.off, 'Rest time', 0), 'at', power('Rest power', s.off.target)),
        ];
        case 'free': return [seconds(s), 'at your own effort, with the trainer following the road'];
        default: return [];
      }
    };
    const change = (fn: () => void) => () => { fn(); host.redraw(); };
    const row = (s: Step, i: number) => h('li', {},
      h('strong', {}, STEP_NAMES[s.kind]),
      h('div', { class: 'fields' }, ...fields(s)),
      h('div', { class: 'row' },
        h('button', { disabled: i === 0, 'aria-label': 'Move up', title: 'Move up', onClick: change(() => { w.steps.splice(i - 1, 0, ...w.steps.splice(i, 1)); }) }, '↑'),
        h('button', { disabled: i === w.steps.length - 1, 'aria-label': 'Move down', title: 'Move down', onClick: change(() => { w.steps.splice(i + 1, 0, ...w.steps.splice(i, 1)); }) }, '↓'),
        h('button', { onClick: change(() => { w.steps.splice(i + 1, 0, structuredClone(s)); }) }, 'Duplicate'),
        h('button', { class: 'danger', onClick: change(() => { w.steps.splice(i, 1); }) }, 'Remove')));

    const name = h('input', { type: 'text', maxlength: 80, value: w.name, placeholder: 'My workout', onInput: () => { w.name = name.value; } });
    return h('section', { class: 'builder' },
      h('div', { class: 'course-head' },
        h('label', { class: 'name' }, 'Workout name', name),
        h('p', {}, 'Total ', total, `, with your FTP at ${ftp} W`)),
      chart,
      h('ol', { class: 'step-editor' }, ...w.steps.map(row)),
      h('div', { class: 'row' }, h('span', { class: 'add' }, 'Add'), ...Object.entries(NEW_STEP).map(([kind, make]) => h('button', {
        disabled: w.steps.length >= MAX_STEPS,
        // A new step goes before the cool-down, where it nearly always belongs.
        onClick: change(() => {
          const last = w.steps[w.steps.length - 1];
          w.steps.splice(last?.kind === 'cooldown' && kind !== 'cooldown' ? w.steps.length - 1 : w.steps.length, 0, make());
        }),
      }, STEP_NAMES[kind as Step['kind']]))),
      h('div', { class: 'go' },
        h('button', { class: 'primary', disabled: !w.steps.length, onClick: () => void this.save(w) }, 'Save workout'),
        h('button', { onClick: () => { this.draft = null; host.redraw(); } }, 'Cancel')));
  }

  private async save(w: Workout): Promise<void> {
    try {
      const saved = await window.api.saveWorkout(w);
      await this.load();
      this.selected = saved.id;
      this.draft = null;
      this.host.redraw();
    } catch (e) { this.host.notice(`The workout could not be saved: ${(e as Error).message}`); }
  }
}

function describe(s: Step, ftp: number): string {
  const p = (t: Target) => (t.unit === 'ftp' ? `${t.value}% (${wattsOf(t, ftp)} W)` : `${t.value} W`);
  switch (s.kind) {
    case 'warmup': case 'cooldown': case 'change': return `${duration(s.seconds)} from ${p(s.from)} to ${p(s.to)}`;
    case 'steady': return `${duration(s.seconds)} at ${p(s.target)}`;
    case 'free': return `${duration(s.seconds)} at your own effort`;
    case 'intervals': return `${s.repeat} × ${duration(s.on.seconds)} at ${p(s.on.target)}${s.off.seconds ? `, ${duration(s.off.seconds)} at ${p(s.off.target)} after each` : ''}`;
    case 'ramp': return `${s.start} W, then ${s.add} W more every ${fmt.time(s.seconds)} until you stop`;
  }
}
