import type { Course } from '../../shared/course';
import { stepSpeed, type RiderBody } from '../../shared/physics';
import {
  blocksOf, FTP_RANGE, lengthOf, previewBlocks, STEP_SECONDS, TARGET_RANGE, wattsOf, type Block, type Step, type Target, type Workout,
} from '../../shared/workout';
import { LIBRARY } from '../../shared/workoutLibrary';
import { drawWorkout } from './charts';
import { fmt, h, numberField, numberInput } from './dom';

export interface WorkoutsHost {
  settings(): RiderBody & { ftp: number };
  saveFtp(ftp: number): Promise<void>;
  courses(): Course[];
  course(): Course;
  selectCourse(c: Course): void;
  trainerReady(): boolean;
  start(workout: Workout, demo: boolean): void;
  redraw(): void;
  whenShown(fn: () => void): void;
  confirm(text: string, label: string, act: () => Promise<void>): void;
  notice(text: string): void;
}

const STEP_NAMES: Record<Step['kind'], string> = {
  warmup: 'Warm-up', steady: 'Steady', intervals: 'Intervals', cooldown: 'Cool-down', free: 'Free riding', ramp: 'Ramp',
};
const pct = (value: number): Target => ({ unit: 'ftp', value });
const NEW_STEP: Partial<Record<Step['kind'], () => Step>> = {
  warmup: () => ({ kind: 'warmup', seconds: 600, from: pct(45), to: pct(75) }),
  steady: () => ({ kind: 'steady', seconds: 600, target: pct(75) }),
  intervals: () => ({ kind: 'intervals', repeat: 5, on: { seconds: 180, target: pct(110) }, off: { seconds: 180, target: pct(50) } }),
  cooldown: () => ({ kind: 'cooldown', seconds: 480, from: pct(60), to: pct(40) }),
  free: () => ({ kind: 'free', seconds: 300 }),
};

const duration = (s: number) => {
  const [m, rest] = [Math.floor(s / 60), s % 60];
  return [m ? `${m} min` : '', rest ? `${rest} s` : ''].filter(Boolean).join(' ') || '0 s';
};

/** The Workouts tab: the library, one workout's details, and the builder. */
export class WorkoutsTab {
  private own: Workout[] = [];
  private selected = LIBRARY[0].id;
  private draft: Workout | null = null;
  private reach = new Map<string, number>();

  constructor(private readonly host: WorkoutsHost) {}

  /** The builder keeps its own fields up to date, so a sensor event must not replace it mid-typing. */
  get editing(): boolean { return this.draft !== null; }

  async load(): Promise<void> { this.own = await window.api.workouts(); }

  private all(): Workout[] { return [...LIBRARY, ...this.own]; }
  private current(): Workout { return this.all().find((w) => w.id === this.selected) ?? LIBRARY[0]; }

  view(): HTMLElement { return this.draft ? this.builder(this.draft) : this.library(); }

  /* ---------- library ---------- */

  private library(): HTMLElement {
    const { host } = this;
    const { ftp } = host.settings();
    const w = this.current();
    const item = (x: Workout) => h('button', {
      class: x === w ? 'course on' : 'course', onClick: () => { this.selected = x.id; host.redraw(); },
    }, h('strong', {}, x.name), h('span', {}, `${x.test === 'ramp' ? 'About ' : ''}${duration(this.rounded(x, ftp))}`));
    const group = (title: string, list: Workout[]) => [h('h3', {}, title), ...list.map(item)];

    const blocks = previewBlocks(w, ftp);
    const chart = h('canvas', { class: 'workout-chart', role: 'img', 'aria-label': `Power over time for ${w.name}` });
    host.whenShown(() => drawWorkout(chart, blocks, ftp));
    const isOwn = this.own.includes(w);
    const course = host.course();
    const fits = this.fits(course, w);
    const ready = host.trainerReady();

    return h('div', { class: 'ride-layout' },
      h('aside', { class: 'course-list' },
        h('button', { onClick: () => this.edit({ id: `workout-${Date.now()}`, name: '', description: '', steps: [NEW_STEP.warmup!(), NEW_STEP.intervals!(), NEW_STEP.cooldown!()] }) }, 'Build a workout…'),
        ...(this.own.length ? group('My workouts', this.own) : []),
        ...group('FTP tests', LIBRARY.filter((x) => x.test)),
        ...group('Library', LIBRARY.filter((x) => !x.test))),
      h('section', { class: 'course-view' },
        h('div', { class: 'course-head' },
          h('div', {}, h('h2', {}, w.name), w.description ? h('p', {}, w.description) : null),
          h('div', { class: 'ftp-field' }, numberField('Your FTP (watts)', ftp, FTP_RANGE.min, FTP_RANGE.max, (v) => void host.saveFtp(Math.round(v)).then(() => host.redraw())))),
        chart,
        h('ol', { class: 'workout-steps' }, ...w.steps.map((s) => h('li', {}, h('strong', {}, s.kind === 'free' ? s.label ?? STEP_NAMES.free : STEP_NAMES[s.kind]), h('span', {}, describe(s, ftp))))),
        h('div', { class: 'options' },
          h('label', {}, 'Ride it on', h('select', { onChange: (e: Event) => { host.selectCourse(host.courses()[Number((e.target as HTMLSelectElement).value)]); host.redraw(); } },
            ...host.courses().map((c, i) => h('option', { value: i, selected: c === course }, c.file.name))))),
        h('div', { class: 'go' },
          h('button', { class: 'primary large', disabled: !ready || !fits, onClick: () => host.start(w, false) }, w.test ? 'Start test' : 'Start workout'),
          h('button', { disabled: !fits, onClick: () => host.start(w, true) }, 'Try without a trainer'),
          w.test ? null : h('button', { onClick: () => this.edit(isOwn ? structuredClone(w)
            : { ...structuredClone(w), id: `workout-${Date.now()}`, name: `${w.name} (my version)` }) }, isOwn ? 'Edit' : 'Copy and edit'),
          isOwn ? h('button', { class: 'danger', onClick: () => host.confirm(`Delete "${w.name}"?`, 'Delete workout', async () => {
            await window.api.deleteWorkout(w.id);
            await this.load();
            host.redraw();
          }) }, 'Delete') : null),
        !fits ? h('p', { class: 'status lost' }, 'This route is too short for the workout. Choose a longer one.')
          : !ready ? h('p', { class: 'small' }, 'Connect your trainer under Trainer and sensors to start.') : null,
        h('p', { class: 'small' }, w.test
          ? 'The result is saved as your FTP, and every workout with percentage targets follows it. Stopping early leaves your FTP as it is.'
          : 'The trainer holds the target power whatever your gear or cadence. The road and scenery still go by at the speed your power earns.')));
  }

  /** The ramp test has no fixed length, so its estimate is rounded to minutes like the others. */
  private rounded(w: Workout, ftp: number): number { return Math.round(lengthOf(previewBlocks(w, ftp)) / 60) * 60 || lengthOf(previewBlocks(w, ftp)); }

  /** Whether the course is long enough for the whole workout, ridden from its start. */
  private fits(c: Course, w: Workout): boolean {
    const { ftp, riderKg, bikeKg, cda, crr } = this.host.settings();
    const blocks: Block[] = previewBlocks(w, ftp);
    const total = lengthOf(blocks);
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
        case 'warmup': case 'cooldown': return [seconds(s), h('span', { class: 'field' }, 'from', power('Starting power', s.from)), h('span', { class: 'field' }, 'to', power('Final power', s.to))];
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
        disabled: w.steps.length >= 100,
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
    case 'warmup': case 'cooldown': return `${duration(s.seconds)} from ${p(s.from)} to ${p(s.to)}`;
    case 'steady': return `${duration(s.seconds)} at ${p(s.target)}`;
    case 'free': return `${duration(s.seconds)} at your own effort`;
    case 'intervals': return `${s.repeat} × ${duration(s.on.seconds)} at ${p(s.on.target)}${s.off.seconds ? `, ${duration(s.off.seconds)} at ${p(s.off.target)} after each` : ''}`;
    case 'ramp': return `${s.start} W, then ${s.add} W more every ${fmt.time(s.seconds)} until you stop`;
  }
}
