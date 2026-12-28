import type { Course } from '../../shared/course';
import type { RideSession } from '../../shared/session';
import { fmt, h } from '../ui/dom';

const SEEN_FROM = 1000; // metres before its start

/** The climb or sprint you are on, or the one coming up, with your best times. */
export class SegmentCard {
  readonly el = h('div', { class: 'segment-card', hidden: true });

  constructor(private readonly session: RideSession, private readonly course: Course, private readonly times: Map<string, number[]>) {}

  draw(): void {
    const { course, el, session } = this;
    const { distance, time, timer } = session;
    const { active } = timer;
    const next = active || session.dir < 0 ? null : timer.next(distance, session.finish);
    const show = active || (next && next.distance < SEEN_FROM);
    el.hidden = !show;
    if (!show) return;
    const segment = active ? active.segment : next!.segment;
    const top = (this.times.get(segment.id) ?? []).slice(0, 3);
    const togo = active ? active.lap * course.lapLength + segment.end - distance : next!.distance;
    el.className = `segment-card ${segment.kind}`;
    el.replaceChildren(
      h('strong', {}, segment.name),
      h('span', {}, `${fmt.distU(segment.end - segment.start)} at ${fmt.pct(segment.avgGrade)}`),
      h('b', {}, active ? fmt.time(time - active.startedAt) : `in ${fmt.near(togo)}`),
      h('span', {}, active ? `${fmt.near(togo)} to go` : ''),
      top.length ? h('ol', { class: 'top-times', 'aria-label': 'Your fastest times' },
        ...top.map((t, i) => h('li', {}, `${fmt.place(i + 1)} `, h('b', {}, fmt.time(t))))) : '');
  }
}
