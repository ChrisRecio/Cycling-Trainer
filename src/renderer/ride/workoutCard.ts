import type { RideSession } from '../../shared/session';
import { lengthOf, onTarget, previewBlocks, SCALE, type RunEvent, type WorkoutRun } from '../../shared/workout';
import { drawWorkout } from '../ui/charts';
import { fmt, h } from '../ui/dom';
import type { RideAction } from './keys';
import type { Feedback } from './rideState';

type Block = WorkoutRun['block'];
const asked = (b: Block) => (b.from === null ? 'your own effort' : b.from === b.to ? `${b.from} W` : `${b.from} to ${b.to} W`);

/** The step being ridden, the whole workout as a chart, and the buttons to change it. */
export class WorkoutCard {
  readonly el: HTMLElement;
  private readonly text = h('div', { class: 'workout-text' });
  private readonly chart = h('canvas', { class: 'workout-progress' });
  private readonly intensity = h('b', {});
  private readonly holdButton = h('button', {
    title: 'Let the trainer hold the target, or follow the road (T)', onClick: () => this.change('hold'),
  });
  private readonly keys = h('div', { class: 'workout-keys' },
    h('button', { title: 'Easier (down arrow)', 'aria-label': 'Easier', onClick: () => this.change('easier') }, '−'), this.intensity,
    h('button', { title: 'Harder (up arrow)', 'aria-label': 'Harder', onClick: () => this.change('harder') }, '+'),
    h('button', { title: 'Add a minute to this step (M)', onClick: () => this.change('minute') }, '+1 min'),
    h('button', { title: 'Skip the rest of this step (N)', onClick: () => this.change('skip') }, 'Skip'), this.holdButton);

  constructor(private readonly session: RideSession, private readonly say: Feedback, private readonly onEvent: (e: RunEvent) => void) {
    this.el = h('div', { class: 'workout-card' }, this.text, this.chart, this.keys);
  }

  /** Makes the workout harder, easier, longer or shorter, or lets go of the trainer. */
  change(action: RideAction): void {
    const run = this.session.workout;
    (document.activeElement as HTMLElement | null)?.blur(); // so Space does not press a button again
    if (!run?.adjustable) return;
    if (action === 'harder') run.setScale(run.scale + SCALE.step);
    else if (action === 'easier') run.setScale(run.scale - SCALE.step);
    else if (action === 'minute') run.extend(60);
    else if (action === 'skip') for (const e of run.skip()) this.onEvent(e);
    else if (action === 'hold') {
      run.hold = !run.hold;
      this.say.toast(run.hold ? 'The trainer holds your target power' : 'The trainer follows the road. Keep to the target yourself.');
    }
    this.draw();
  }

  draw(): void {
    const run = this.session.workout;
    if (!run) return;
    this.keys.hidden = !run.adjustable;
    this.intensity.textContent = `${Math.round(run.scale * 100)}%`;
    this.holdButton.textContent = run.hold ? 'Hold: on' : 'Hold: off';
    this.chart.hidden = run.done;
    if (run.done) {
      this.text.replaceChildren(h('strong', {}, 'Workout complete'), h('span', {}, 'Esc to end and save'));
      return;
    }
    this.text.replaceChildren(...stepText(run));
    // A ramp test has no set end, so show it only a little further than expected.
    const until = run.inRamp || run.blocks.some((b) => b.ramp && b.start > run.time)
      ? Math.max(run.time + 120, lengthOf(previewBlocks(run.workout, run.ftp))) : Infinity;
    drawWorkout(this.chart, run.blocks.filter((b) => b.start < until), run.ftp, run.time);
  }
}

function stepText(run: WorkoutRun): HTMLElement[] {
  const { average, askedAverage, block, next, previous, target } = run;
  const verdict = average === null || askedAverage === null ? '' : onTarget(average, askedAverage);
  return [
    h('strong', {}, block.label),
    h('div', { class: 'now' }, h('b', {}, target === null ? 'Free' : `${target} W`), h('b', {}, fmt.time(Math.ceil(run.remaining)))),
    h('div', { class: 'average' }, h('span', {}, 'Average this step'),
      h('b', { class: verdict }, average === null ? '--' : `${Math.round(average)} W`)),
    ...(previous ? [h('div', { class: 'average last' }, h('span', {}, `Last: ${previous.label}`),
      h('span', {}, `${Math.round(previous.average)} W`))] : []),
    h('span', {}, whatNext(run, next)),
  ];
}

function whatNext(run: WorkoutRun, next: Block | null | undefined): string {
  if (run.holding) return 'Pedal to carry on';
  if (run.inRamp) return 'Stop pedalling or press E when you cannot go on';
  return next ? `Next: ${next.label}, ${asked(next)}` : 'Last step';
}
