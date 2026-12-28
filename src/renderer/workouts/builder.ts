import {
  blocksOf, lengthOf, MAX_STEPS, STEP_SECONDS, TARGET_RANGE, wattsOf, type Step, type Target, type Workout,
} from '../../shared/workout';
import { drawWorkout } from '../ui/charts';
import { h, numberInput } from '../ui/dom';
import { duration, STEP_NAMES } from './words';

const pct = (value: number): Target => ({ unit: 'ftp', value });
const NEW_STEP: Partial<Record<Step['kind'], () => Step>> = {
  warmup: () => ({ kind: 'warmup', seconds: 600, from: pct(45), to: pct(75) }),
  steady: () => ({ kind: 'steady', seconds: 600, target: pct(75) }),
  intervals: () => ({ kind: 'intervals', repeat: 5, on: { seconds: 180, target: pct(110) }, off: { seconds: 180, target: pct(50) } }),
  change: () => ({ kind: 'change', seconds: 300, from: pct(60), to: pct(100) }),
  cooldown: () => ({ kind: 'cooldown', seconds: 480, from: pct(60), to: pct(40) }),
  free: () => ({ kind: 'free', seconds: 300 }),
};

/** A first draft with the three steps most workouts have. */
export const newWorkout = (): Workout => ({
  id: `workout-${Date.now()}`, name: '', description: '', steps: [NEW_STEP.warmup!(), NEW_STEP.intervals!(), NEW_STEP.cooldown!()],
});

export interface BuilderHost {
  ftp: number;
  redraw(): void;
  whenShown(fn: () => void): void;
  save(w: Workout): void;
  cancel(): void;
}

/** The form that makes or changes a workout. Fields write straight into the draft. */
export class Builder {
  private readonly chart = h('canvas', { class: 'workout-chart', role: 'img', 'aria-label': 'Power over time' });
  private readonly total = h('output', {});
  /** Brings the watts beside each target up to date. */
  private readonly watts: (() => void)[] = [];

  constructor(private readonly w: Workout, private readonly host: BuilderHost) {}

  view(): HTMLElement {
    const { w, host } = this;
    host.whenShown(() => this.paint());
    const name = h('input', {
      type: 'text', maxlength: 80, value: w.name, placeholder: 'My workout', onInput: () => { w.name = name.value; },
    });
    return h('section', { class: 'builder' },
      h('div', { class: 'course-head' },
        h('label', { class: 'name' }, 'Workout name', name),
        h('p', {}, 'Total ', this.total, `, with your FTP at ${host.ftp} W`)),
      this.chart,
      h('ol', { class: 'step-editor' }, ...w.steps.map((s, i) => this.row(s, i))),
      h('div', { class: 'row' }, h('span', { class: 'add' }, 'Add'), ...Object.entries(NEW_STEP).map(([kind, make]) => h('button', {
        disabled: w.steps.length >= MAX_STEPS, onClick: () => this.change(() => addStep(w.steps, make())),
      }, STEP_NAMES[kind as Step['kind']]))),
      h('div', { class: 'go' },
        h('button', { class: 'primary', disabled: !w.steps.length, onClick: () => host.save(w) }, 'Save workout'),
        h('button', { onClick: () => host.cancel() }, 'Cancel')));
  }

  private paint(): void {
    const blocks = blocksOf(this.w, this.host.ftp);
    drawWorkout(this.chart, blocks, this.host.ftp);
    this.total.textContent = duration(lengthOf(blocks));
    for (const f of this.watts) f();
  }

  private change(act: () => void): void { act(); this.host.redraw(); }

  private row(s: Step, i: number): HTMLElement {
    const { steps } = this.w;
    const move = (label: string, sign: string, to: number) => h('button', {
      disabled: to < 0 || to >= steps.length, 'aria-label': label, title: label,
      onClick: () => this.change(() => { steps.splice(to, 0, ...steps.splice(i, 1)); }),
    }, sign);
    return h('li', {},
      h('strong', {}, STEP_NAMES[s.kind]),
      h('div', { class: 'fields' }, ...this.fields(s)),
      h('div', { class: 'row' },
        move('Move up', '↑', i - 1),
        move('Move down', '↓', i + 1),
        h('button', { onClick: () => this.change(() => { steps.splice(i + 1, 0, structuredClone(s)); }) }, 'Duplicate'),
        h('button', { class: 'danger', onClick: () => this.change(() => { steps.splice(i, 1); }) }, 'Remove')));
  }

  private fields(s: Step): (Node | string)[] {
    const field = (...parts: (Node | string)[]) => h('span', { class: 'field' }, ...parts);
    const pair = (...parts: (Node | string)[]) => h('span', { class: 'pair' }, ...parts);
    switch (s.kind) {
      case 'warmup': case 'cooldown': case 'change':
        return [this.time(s), field('from', this.power('Starting power', s.from)), field('to', this.power('Final power', s.to))];
      case 'steady': return [this.time(s), 'at', this.power('Power', s.target)];
      case 'intervals': {
        const repeat = numberInput(s.repeat, 1, 50, (v) => { s.repeat = Math.round(v); this.paint(); }, { 'aria-label': 'Repeats' });
        return [
          field(repeat, 'times'),
          pair('Work', this.time(s.on, 'Work time'), 'at', this.power('Work power', s.on.target)),
          pair('Rest', this.time(s.off, 'Rest time', 0), 'at', this.power('Rest power', s.off.target)),
        ];
      }
      case 'free': return [this.time(s), 'at your own effort, with the trainer following the road'];
      default: return [];
    }
  }

  private time(o: { seconds: number }, label = 'Time', lowest: number = STEP_SECONDS.min): HTMLElement {
    const update = () => {
      o.seconds = Math.min(STEP_SECONDS.max, Math.max(lowest, Number(m.value) * 60 + Number(sec.value)));
      m.value = String(Math.floor(o.seconds / 60));
      sec.value = String(o.seconds % 60);
      this.paint();
    };
    const m = numberInput(Math.floor(o.seconds / 60), 0, STEP_SECONDS.max / 60, update, { 'aria-label': `${label}, minutes` });
    const sec = numberInput(o.seconds % 60, 0, 59, update, { 'aria-label': `${label}, seconds` });
    return h('span', { class: 'field' }, m, 'min', sec, 's');
  }

  private power(label: string, t: Target): HTMLElement {
    const { ftp } = this.host;
    const { min, max } = TARGET_RANGE[t.unit];
    const shown = h('span', { class: 'small watts' });
    this.watts.push(() => {
      shown.textContent = t.unit === 'ftp' ? `= ${wattsOf(t, ftp)} W` : `= ${Math.round((t.value / ftp) * 100)}%`;
    });
    const value = numberInput(t.value, min, max, (v) => { t.value = Math.round(v); this.paint(); }, { 'aria-label': label });
    const unit = h('select', {
      'aria-label': `${label}, unit`,
      onChange: () => this.change(() => switchUnit(t, unit.value as Target['unit'], ftp)),
    },
    h('option', { value: 'ftp', selected: t.unit === 'ftp' }, '% of FTP'),
    h('option', { value: 'watts', selected: t.unit === 'watts' }, 'watts'));
    return h('span', { class: 'field' }, value, unit, shown);
  }
}

/** A new step goes before the cool-down, where it nearly always belongs. */
export function addStep(steps: Step[], step: Step): void {
  const beforeLast = steps.at(-1)?.kind === 'cooldown' && step.kind !== 'cooldown';
  steps.splice(beforeLast ? steps.length - 1 : steps.length, 0, step);
}

/** Keeps the same effort when switching between watts and percent, so nothing jumps. */
export function switchUnit(t: Target, unit: Target['unit'], ftp: number): void {
  const { min, max } = TARGET_RANGE[unit];
  const same = unit === 'watts' ? wattsOf(t, ftp) : Math.round((t.value / ftp) * 100);
  t.unit = unit;
  t.value = Math.min(max, Math.max(min, same));
}
