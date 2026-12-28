import type { PacingPlan } from '../../shared/pacing';
import { FuelReminders, reminderText, type Reminder } from '../../shared/rehearsal';
import { fmt, h } from '../ui/dom';
import type { Feedback, RideScreenOptions, RideState } from './rideState';

const REMINDER_FOR = 60; // seconds of riding that a reminder stays on the card

/** The pacing plan's target, how far you are ahead of it, and when to eat and drink. */
export class PlanCard {
  readonly el = h('div', { class: 'workout-card', hidden: true });
  private readonly reminders: FuelReminders | null;
  private reminded: { text: string; until: number } | null = null;

  constructor(private readonly o: Pick<RideScreenOptions, 'session' | 'plan' | 'fuel'>, private readonly state: RideState,
    private readonly say: Feedback) {
    this.reminders = o.fuel && new FuelReminders(o.fuel, o.session.time);
  }

  /** The reminder on the card, while it is new. */
  get reminder(): string | null { return this.reminded && this.o.session.time < this.reminded.until ? this.reminded.text : null; }

  /** Says when it is time to eat or drink. */
  tick(): void {
    const due = this.state.planned && this.reminders?.due(this.o.session.time);
    if (due) this.remind(due);
  }

  private remind(r: Reminder): void {
    const text = reminderText(r);
    this.reminded = { text, until: this.o.session.time + REMINDER_FOR };
    this.say.toast(text, true);
    this.say.chime(false);
    this.say.say({ kind: 'fuel', text: `${text}.` });
  }

  /** The reminder just given, or how long until the next. */
  private fuelLine(): HTMLElement | null {
    const { reminder } = this;
    if (reminder) return h('strong', { class: 'fuel-now' }, reminder);
    const { carbs, fluid } = this.reminders?.next(this.o.session.time) ?? { carbs: null, fluid: null };
    const wait = [carbs !== null && `Eat in ${fmt.time(Math.ceil(carbs))}`, fluid !== null && `drink in ${fmt.time(Math.ceil(fluid))}`]
      .filter(Boolean).join(', ');
    return wait ? h('span', {}, wait.charAt(0).toUpperCase() + wait.slice(1)) : null;
  }

  draw(): void {
    const { plan } = this.o;
    const shown = !!plan && this.state.planned;
    this.el.hidden = !shown;
    if (shown) this.el.replaceChildren(h('div', { class: 'workout-text' }, ...this.lines(plan)));
  }

  private lines(plan: PacingPlan): (HTMLElement | string)[] {
    const { distance, time } = this.o.session;
    const lead = plan.timeAt(distance) - time;
    const off = fmt.time(Math.abs(lead));
    const next = plan.next(distance);
    return [
      h('strong', {}, 'Pacing plan'),
      h('div', { class: 'now' }, h('b', {}, `${plan.target(distance)} W`),
        h('b', { class: lead < -5 ? '' : 'good' }, `${lead >= 0 ? '+' : '−'}${off}`)),
      h('span', {}, `${off} ${lead >= 0 ? 'ahead of' : 'behind'} the plan. Finish in about ${fmt.time(plan.seconds - lead)}`),
      next && next.distance < 3000 ? h('span', {}, `${next.watts} W in ${fmt.near(next.distance)}`) : '',
      this.fuelLine() ?? '',
    ];
  }
}
