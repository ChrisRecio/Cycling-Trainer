import type { CalibrationStep } from '../../shared/calibration';
import { openDialog } from '../ui/dialogs';
import { fmt, h } from '../ui/dom';
import type { App } from './app';

/** What the rider is told at each step. */
function advice(step: CalibrationStep, goal: string): string {
  return {
    waiting: 'Keep pedalling. Waiting for the trainer to answer…',
    faster: `Speed up${goal}.`,
    coast: 'Stop pedalling now, and let the wheel slow down by itself.',
    done: 'Done. The trainer keeps the result.',
    failed: 'That did not work. Speed up smoothly, then stop pedalling completely as soon as you are told to.',
    noAnswer: 'Your trainer did not answer. Calibrate it in its own app instead, such as Tacx Training. '
      + 'The trainer keeps the result, so it counts here too.',
  }[step];
}

/** Guides the rider through a spin-down. */
export function calibrate({ devices, render }: App): void {
  const text = h('p', { role: 'status' });
  const speed = h('b', { class: 'speed' });
  const again = h('button', { hidden: true, onClick: () => begin() }, 'Try again');
  const close = h('button', { onClick: () => d.close() }, 'Cancel');
  const show = () => {
    const c = devices.calibration;
    if (!c) return;
    c.tick(performance.now() / 1000);
    speed.textContent = `${fmt.speed(devices.wheelSpeed)} ${fmt.speedUnit()}`;
    text.textContent = advice(c.step, c.target ? ` to ${fmt.speed(c.target)} ${fmt.speedUnit()}` : '');
    speed.hidden = c.over;
    again.hidden = !c.over || c.step === 'done';
    close.textContent = c.over ? 'Close' : 'Cancel';
  };
  const begin = () => { devices.calibrate().catch(() => {}).finally(show); };
  const d = openDialog({ class: 'calibration' }, h('h2', {}, 'Calibrate the trainer'), speed, text,
    h('div', { class: 'row' }, again, close));
  const timer = setInterval(show, 200);
  d.addEventListener('close', () => {
    clearInterval(timer);
    void devices.endCalibration().finally(render);
  });
  begin();
}
