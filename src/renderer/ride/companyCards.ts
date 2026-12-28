import type { PaceState } from '../../shared/pace';
import { rivalOf } from '../../shared/rivals';
import type { RideSession } from '../../shared/session';
import { fmt, h } from '../ui/dom';
import type { Feedback } from './rideState';

const ATTACK_SEEN = 150; // metres
const MOST_NEARBY = 6;

/** Who rides with you: your place in a race, the pace group, and the riders around you. */
export class CompanyCards {
  readonly el: HTMLElement[];
  private readonly race = h('div', { class: 'pace-card with' });
  private readonly pace = h('div', { class: 'pace-card' });
  private readonly nearby = h('ol', { class: 'nearby' });
  private paceState: PaceState = 'with';

  constructor(private readonly session: RideSession, private readonly say: Feedback) {
    this.el = [...(session.race ? [this.race] : []), ...(session.pace ? [this.pace] : []), this.nearby];
  }

  draw(): void {
    const { distance, ghost, time } = this.session;
    this.drawPace(distance);
    this.drawRace(distance);
    this.drawNearby(distance, ghost?.distanceAt(time));
  }

  private drawRace(distance: number): void {
    const { race, racing, place } = this.session;
    if (!race) return;
    for (const b of race.attacks.splice(0)) {
      if (!racing || Math.abs(b.d - distance) >= ATTACK_SEEN) continue;
      this.say.toast(`${b.name} attacks`);
      this.say.say({ kind: 'race', text: `${b.name} attacks.` });
    }
    this.race.replaceChildren(h('strong', {}, `Race: ${fmt.place(place!)} of ${race.bots.length + 1}`),
      h('span', {}, this.raceText(race, distance)));
  }

  private raceText(race: NonNullable<RideSession['race']>, distance: number): string {
    if (this.session.crossed) return 'You have finished';
    const ahead = race.bots.filter((b) => !b.finished && b.d > distance).sort((p, q) => p.d - q.d).at(0);
    if (!ahead) return this.session.place === 1 ? 'You are in the lead' : 'Everyone ahead of you has finished';
    const style = race.o.entries && rivalOf(ahead.name)?.style.name.toLowerCase();
    return `${ahead.name}${style ? `, ${style},` : ''} ${fmt.near(ahead.d - distance)} ahead`;
  }

  private drawPace(distance: number): void {
    const { pace } = this.session;
    if (!pace) return;
    const state = pace.state(distance);
    if (state === 'slipping' && this.paceState === 'with') {
      this.say.toast('You are dropping off the group');
      this.say.say({ kind: 'race', text: 'You are dropping off the group.' });
    }
    this.paceState = state;
    const gap = fmt.near(Math.abs(pace.gap(distance)));
    this.pace.className = `pace-card ${state}`;
    this.pace.replaceChildren(
      h('strong', {}, `Pace group: ${pace.wkg.toFixed(1)} W/kg, ${Math.round(pace.watts)} W`),
      h('span', {}, {
        with: 'You are with them', ahead: 'You are ahead of them',
        slipping: `${gap} behind, push to get back`, dropped: `${gap} behind. G brings them back`,
      }[state]));
  }

  private drawNearby(distance: number, ghostD?: number): void {
    const { session } = this;
    const rows: { name: string; gap: number; cls: string; extra: string }[] = [
      { name: 'You', gap: 0, cls: 'me', extra: session.drafting ? 'drafting' : '' },
      ...session.bots.bots.filter((b) => !b.on && b.dir === session.dir).map((b) => ({
        name: b.name, gap: (b.d - distance) * b.dir, cls: '', extra: `${(b.power / b.body.riderKg).toFixed(1)} W/kg`,
      })),
    ];
    const near = rows.sort((p, q) => Math.abs(p.gap) - Math.abs(q.gap)).slice(0, MOST_NEARBY).sort((p, q) => q.gap - p.gap);
    if (ghostD !== undefined) {
      const lead = session.ghost!.lead(session.time, distance);
      near.unshift({
        name: 'Past ride', gap: ghostD - distance, cls: 'ghost',
        extra: lead === null ? 'finished' : `${fmt.time(Math.abs(lead))} ${lead >= 0 ? 'behind you' : 'ahead'}`,
      });
    }
    this.nearby.replaceChildren(...near.map((r) => h('li', { class: r.cls },
      h('span', {}, r.name), h('span', {}, r.extra),
      h('span', { class: 'gap' }, r.cls === 'me' ? '' : `${r.gap >= 0 ? '+' : '−'}${fmt.near(Math.abs(r.gap))}`))));
  }
}
