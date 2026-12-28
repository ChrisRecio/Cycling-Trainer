import type { RideNumber } from '../../shared/api';
import { drawEffort, drawHeart, effortColor, gradeColor, zoneName } from '../ui/charts';
import { fmt, h } from '../ui/dom';
import type { RideScreenOptions, RideState } from './rideState';

type Key = RideNumber | 'power';
const GRAPH_SECONDS = 300;

/** The numbers beside and above the road. The rider chooses which of them show. */
export class Numbers {
  /** Down the left side. */
  readonly left: HTMLElement;
  /** Along the top, or nothing when all of it is hidden. */
  readonly top: HTMLElement | null;
  private readonly text = new Map<Key, HTMLElement>();
  private readonly effort = h('canvas', { class: 'effort', title: 'Your power over the last five minutes. The dashed line is your FTP.' });
  private readonly heart = h('canvas', { class: 'effort heart', title: 'Your heart rate over the last five minutes.' });

  constructor(private readonly o: Pick<RideScreenOptions, 'session' | 'settings'>, private readonly state: RideState) {
    const shown = (id: RideNumber) => !o.settings.hidden.includes(id);
    const cell = (key: Key, label: string, cls = '') => {
      const v = h('b', {}, '0');
      this.text.set(key, v);
      return key === 'power' || shown(key) ? h('div', { class: `cell ${cls}` }, v, h('span', {}, label)) : null;
    };
    this.left = h('div', { class: 'hud-left' },
      cell('power', 'watts', 'big'),
      cell('hr', 'bpm', 'hr'), cell('cadence', 'rpm'),
      cell('kj', 'kJ'), cell('avgPower', 'avg watts'),
      cell('wkg', 'W/kg'), cell('zone', 'power zone', 'zone'),
      shown('powerGraph') ? this.effort : null, shown('heartGraph') ? this.heart : null);
    const top = [
      cell('speed', fmt.speedUnit()), cell('avgSpeed', `avg ${fmt.speedUnit()}`), cell('grade', 'gradient', 'grade'),
      cell('dist', `${fmt.distUnit()} ridden`), cell('left', ''), cell('time', 'time'), cell('ascent', 'climbed')];
    this.top = top.some(Boolean) ? h('div', { class: 'hud-top' }, ...top) : null;
  }

  private set(key: Key, value: string): void {
    const el = this.text.get(key)!;
    if (el.textContent !== value) el.textContent = value;
  }

  draw(): void {
    const { session, settings: { ftp, riderKg } } = this.o;
    const { input, samples, time } = session;
    const { watts } = this.state;
    this.set('power', String(Math.round(watts)));
    this.set('hr', input.hr ? String(Math.round(input.hr)) : '--');
    this.set('cadence', String(Math.round(input.cadence)));
    this.set('speed', fmt.speed(session.speed));
    this.set('avgSpeed', fmt.speed(session.avgSpeed));
    this.set('kj', Math.round(session.kilojoules).toLocaleString());
    this.set('avgPower', String(Math.round(session.avgPower)));
    this.set('wkg', (watts / riderKg).toFixed(1));
    this.set('zone', zoneName(watts / ftp));
    this.text.get('zone')!.style.borderColor = effortColor(watts / ftp);
    this.set('grade', fmt.pct(session.grade));
    this.text.get('grade')!.style.color = gradeColor(session.grade);
    this.set('dist', fmt.dist(session.ridden, 2));
    this.set('time', fmt.time(time));
    this.set('ascent', fmt.height(session.ascent));
    this.drawLeft();
    if (this.effort.isConnected) drawEffort(this.effort, samples.t, samples.power, ftp, time, GRAPH_SECONDS);
    if (this.heart.isConnected) this.heart.classList.toggle('empty', !drawHeart(this.heart, samples.t, samples.hr, time, GRAPH_SECONDS));
  }

  /** In a workout the time left says more than the distance to a finish the rider will not reach. */
  private drawLeft(): void {
    const { crossed, ridden, trail, workout } = this.o.session;
    const seconds = workout?.left ?? null;
    this.set('left', seconds === null ? fmt.dist(crossed ? ridden - crossed.ridden : this.state.toGo) : fmt.time(Math.ceil(seconds)));
    const label = this.text.get('left')!.nextElementSibling;
    if (!label) return;
    const until = crossed ? 'extra' : trail ? 'to junction' : 'to go';
    label.textContent = seconds === null ? `${fmt.distUnit()} ${until}` : 'workout left';
  }
}
