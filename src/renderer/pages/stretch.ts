import type { Course } from '../../shared/course';
import { sectionBetween, SHORTEST, type Section } from '../../shared/section';
import type { Segment } from '../../shared/segments';
import { dot, drawMap, drawProfile, drawStretch } from '../ui/charts';
import { fmt, h } from '../ui/dom';
import type { App } from './app';

/** The course's map and profile, and the ways to choose the part of it to ride. */
export class Stretch {
  readonly map = h('canvas', { class: 'course-map' });
  readonly profile = h('canvas', {
    class: 'course-profile', title: 'Click to choose where to start, or drag across the part you want to ride',
  });
  /** Two sliders with what they are set to. */
  readonly fields: HTMLElement[];
  private readonly startText = h('output', {});
  private readonly finishText = h('output', {});
  private readonly start: HTMLInputElement;
  private readonly finish: HTMLInputElement;
  private readonly end: number;

  constructor(private readonly app: App, private readonly c: Course, private readonly segments: Segment[]) {
    const { choice } = app;
    const end = this.end = c.lapLength * choice.laps;
    const top = Math.ceil(end / 100) * 100; // so the slider reaches the very end
    const part = choice.partOf(c);
    this.start = this.slider('Start point', 0, top - SHORTEST, part.start,
      (d) => sectionBetween(d, Math.max(choice.partOf(c).finish, d + SHORTEST), end));
    this.finish = this.slider('Finish point', SHORTEST, top, part.finish,
      (d) => sectionBetween(Math.min(choice.partOf(c).start, d - SHORTEST), d, end));
    this.fields = [
      h('label', {}, h('span', {}, 'Start at ', this.startText), this.start),
      h('label', {}, h('span', {}, 'Finish at ', this.finishText), this.finish),
    ];
    this.label(part);
    this.profile.addEventListener('pointerdown', this.grab);
    app.whenShown(() => this.paint(part));
  }

  private slider(label: string, min: number, max: number, value: number, move: (d: number) => Section): HTMLInputElement {
    const el: HTMLInputElement = h('input', {
      type: 'range', min, max, step: 100, value, 'aria-label': label,
      onInput: () => { this.show(move(Math.min(this.end, Number(el.value)))); }, onChange: this.app.render,
    });
    return el;
  }

  private label({ start, finish }: Section): void {
    this.startText.textContent = start ? fmt.distU(start) : 'Start line';
    this.finishText.textContent = finish < this.end - 0.5 ? fmt.distU(finish) : 'Finish line';
  }

  private show(s: Section): void {
    this.app.choice.set(this.c, s);
    this.start.value = String(s.start);
    this.finish.value = String(s.finish);
    this.label(s);
    this.paint(s);
  }

  /** Shows the stretch on the map and the profile, which draws one lap. */
  private paint({ start, finish }: Section): void {
    const { c, map, profile } = this;
    const project = drawMap(map, c, '#e9efe4', 3);
    const at = drawProfile(profile, c, 0, c.lapLength, { segments: this.segments });
    const g = profile.getContext('2d')!;
    const lap = Math.floor(start / c.lapLength) * c.lapLength;
    if (this.app.choice.isPart(c, { start, finish })) {
      drawStretch(map, c, project, start, finish, '#ffc22e', 4);
      if (finish <= lap + c.lapLength) {
        const [from, to, right] = [at(start - lap).x, at(finish - lap).x, at(c.lapLength).x];
        g.fillStyle = 'rgba(16,32,29,.72)';
        g.fillRect(0, 0, from, profile.height);
        g.fillRect(to, 0, right - to, profile.height);
      }
    }
    const mark = (d: number, color: string) => {
      const p = c.centre(d);
      dot(map.getContext('2d')!, project(p.x, p.y), 6, color);
      dot(g, at(c.lapDistance(d)), 6, color);
    };
    if (finish < this.end - 0.5) mark(finish, '#ffffff');
    mark(start, '#ffc22e');
  }

  /** A click sets where to start. Dragging picks the stretch between two places. */
  private readonly grab = (down: PointerEvent): void => {
    if (down.button) return;
    const { app: { choice, render }, c, end, profile } = this;
    profile.setPointerCapture(down.pointerId);
    const place = (e: PointerEvent) => Math.round(Math.min(1, Math.max(0, e.offsetX / profile.clientWidth)) * c.lapLength / 100) * 100;
    let dragged = false;
    const move = (e: PointerEvent) => {
      if (!dragged && Math.abs(e.offsetX - down.offsetX) < 6) return;
      dragged = true;
      this.show(sectionBetween(place(down), place(e), Math.min(end, c.lapLength)));
    };
    const stop = (e: Event) => {
      profile.removeEventListener('pointermove', move);
      for (const over of ['pointerup', 'pointercancel']) profile.removeEventListener(over, stop);
      if (e.type === 'pointerup' && !dragged) {
        const d = place(down);
        this.show(sectionBetween(d, choice.finish !== null && choice.finish >= d + SHORTEST ? choice.finish : end, end));
      }
      setTimeout(render); // the page counts as in use until the button is let go
    };
    profile.addEventListener('pointermove', move);
    for (const over of ['pointerup', 'pointercancel']) profile.addEventListener(over, stop);
  };
}
