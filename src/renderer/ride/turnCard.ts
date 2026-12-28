import { JUNCTION_SEEN } from '../../shared/cues';
import type { Way } from '../../shared/roads';
import type { RideSession } from '../../shared/session';
import { fmt, h } from '../ui/dom';
import type { Feedback } from './rideState';

const PEEK = 8000; // ms that a far junction shows after pressing an arrow
const GOING = { left: 'Turning left', straight: 'Going straight on', right: 'Turning right' };
const SIDES = { left: 'Left', straight: 'Straight on', right: 'Right' };

/** The next junction, with a button for each way out of it. */
export class TurnCard {
  private readonly text = h('span', {});
  private readonly ways = h('div', { class: 'ways' });
  readonly el = h('div', { class: 'turn-card', role: 'status', hidden: true }, this.text, this.ways);
  /** What the buttons show, or empty while there are none. */
  private shown = '';
  private peekUntil = 0;

  constructor(private readonly session: RideSession, private readonly say: Feedback) {}

  /** The junction to show now, if one is near or the rider asked for it. */
  get junction(): RideSession['junction'] {
    const { junction, speed } = this.session;
    const near = junction && junction.distance < Math.max(JUNCTION_SEEN.metres, JUNCTION_SEEN.seconds * speed);
    return near || performance.now() < this.peekUntil ? junction : null;
  }

  /** Take the way left or right of the chosen one. */
  steer(by: number): void {
    const { junction } = this.session;
    if (!junction) return;
    this.peekUntil = performance.now() + PEEK;
    this.pick(junction.picked + by);
  }

  private pick(way: number): void {
    this.session.choose(way);
    this.draw();
  }

  draw(): void {
    const { junction } = this;
    this.el.hidden = !junction;
    if (!junction) { this.shown = ''; return; }
    const { ways, picked, final } = junction;
    this.text.textContent = final ? `${GOING[ways[picked].side]} onto ${ways[picked].name}`
      : `Junction in ${fmt.near(junction.distance)}. Choose with ← →`;
    // Replaced only when something changes, so a click is not lost.
    const show = JSON.stringify([ways.map((w) => [w.edge, w.dir]), picked, final]);
    if (show === this.shown) return;
    if (!this.shown && !this.session.paused) this.say.chime(false);
    this.shown = show;
    this.el.classList.toggle('final', final);
    this.ways.replaceChildren(...ways.map((w, i) => h('button', {
      class: i === picked ? 'way on' : 'way', disabled: final && i !== picked, 'aria-pressed': i === picked, onClick: () => this.pick(i),
    }, ...wayText(w))));
  }
}

/** The arrow points the way a road leaves the junction, with the road you come from at the bottom. */
const wayText = (w: Way): (HTMLElement | null)[] => [
  h('i', { class: 'way-arrow', style: `transform: rotate(${Math.round((-w.angle * 180) / Math.PI)}deg)`,
    'aria-label': SIDES[w.side] }, '↑'),
  h('strong', {}, w.name),
  w.towards ? h('span', { class: 'towards' }, `towards ${w.towards}`) : null,
  h('span', {}, `${w.deadEnd ? 'Dead end after' : 'Next junction:'} ${fmt.distU(w.length)}`),
  h('span', {}, `${fmt.height(w.climb)} up`),
];
