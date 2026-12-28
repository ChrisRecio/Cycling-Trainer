import type { Settings } from '../../shared/api';
import { PACING_RANGE, type PacingPlan } from '../../shared/pacing';
import { heatLoss, isCalm, TEMP_RANGE, WIND_MAX, WINDS, type Conditions } from '../../shared/raceDay';
import { FUEL_MAX, reviewPacing, type Fuel, type ReviewPart } from '../../shared/rehearsal';
import type { Ride } from '../../shared/rides';
import { drawTrace } from './charts';
import { fmt, h, numberField } from './dom';

/** What the Ride page has chosen about pacing. */
export interface PacingChoice {
  /** Percent of FTP; 0 for no plan. */
  pacing: number;
  /** With reminders to eat and drink. */
  rehearse: boolean;
}

/** No plan, only its targets, or a rehearsal. `usual` gives the effort to begin with. */
export function pacingField(choice: PacingChoice, usual: () => number, redraw: () => void): HTMLElement {
  return h('label', {}, 'Pacing plan',
    h('select', { onChange: (e: Event) => {
      const { value } = e.target as HTMLSelectElement;
      choice.pacing = value ? choice.pacing || usual() : 0;
      choice.rehearse = value === 'rehearse';
      redraw();
    } },
    h('option', { value: '' }, 'None'),
    h('option', { value: 'on', selected: !!choice.pacing && !choice.rehearse }, 'Show target watts'),
    h('option', { value: 'rehearse', selected: !!choice.pacing && choice.rehearse }, 'Rehearse the race')));
}

export function pacingCard(plan: PacingPlan, choice: PacingChoice, settings: Settings, save: (patch: Partial<Settings>) => void,
  redraw: () => void): HTMLElement {
  const { raceDay, fuel } = settings;
  const { climbs, flat, descents } = plan.byRoad();
  const parts = [climbs !== null && `about ${climbs} W on climbs`, flat !== null && `${flat} W on the flat`,
    descents !== null && `${descents} W downhill`].filter(Boolean);
  const calm = isCalm(plan.conditions);
  const lost = Math.round(heatLoss(plan.conditions) * 100);
  const weather = (patch: Partial<Conditions>) => save({ raceDay: { ...raceDay, ...patch } });
  const perMs = settings.units === 'imperial' ? 2.236936 : 3.6;
  const hours = plan.seconds / 3600;
  return h('div', { class: 'panel plan-pacing' },
    h('strong', {}, `${calm ? 'Predicted time' : 'Predicted race-day time'}: ${fmt.time(plan.raceSeconds)}`),
    h('p', {}, `Ride ${parts.join(', ')}. That averages ${Math.round(plan.average)} W.${lost
      ? ` The heat takes about ${lost}% off what you can hold, so the targets are that much lower.` : ''}`),
    calm ? null : h('p', {},
      `On the trainer the same watts take ${fmt.time(plan.seconds)}, because the ride itself has no wind and mild air. The ride screen compares you with that time.`),
    h('div', { class: 'options' },
      numberField('Effort (% of FTP)', choice.pacing, PACING_RANGE.min, PACING_RANGE.max,
        (v) => { choice.pacing = Math.round(v); redraw(); }),
      numberField(`Race-day wind (${fmt.speedUnit()})`, Math.round(raceDay.wind * perMs), 0, Math.round(WIND_MAX * perMs),
        (v) => weather({ wind: v / perMs })),
      raceDay.wind ? h('label', {}, 'Wind from',
        h('select', { onChange: (e: Event) => weather({ from: Number((e.target as HTMLSelectElement).value) }) },
          ...WINDS.map((w) => h('option', { value: w.from, selected: w.from === raceDay.from }, w.name)))) : null,
      temperatureField(raceDay.temp, settings.units === 'imperial', (temp) => weather({ temp })),
      heatLoss({ ...raceDay, usedToHeat: false }) >= 0.01 ? h('label', {}, 'Used to the heat (2+ weeks)',
        h('select', { onChange: (e: Event) => weather({ usedToHeat: !!(e.target as HTMLSelectElement).value }) },
          h('option', { value: '' }, 'No'), h('option', { value: 'yes', selected: raceDay.usedToHeat }, 'Yes'))) : null,
      choice.rehearse ? numberField('Carbs (grams an hour)', fuel.carbs, 0, FUEL_MAX.carbs,
        (carbs) => save({ fuel: { ...fuel, carbs } }), 5) : null,
      choice.rehearse ? numberField('Drink (ml an hour)', fuel.fluid, 0, FUEL_MAX.fluid, (fluid) => save({ fuel: { ...fuel, fluid } }),
        50) : null),
    choice.rehearse ? h('p', {}, fuelText(fuel, hours)) : null,
    h('p', { class: 'small' },
      `Worked out from your weight, bike and air drag in Settings, with nobody to shelter behind. Enter the wind as a forecast gives it; it is about half as strong at the height of a rider. ${lost ? 'The loss to heat comes from races of about an hour, and a long one may cost more. ' : ''}The ride screen shows the target and how far ahead or behind you are.`));
}

function fuelText({ carbs, fluid }: Fuel, hours: number): string {
  if (!carbs && !fluid) return 'Set carbs or drink to be reminded of them.';
  const every = [carbs && 'to eat every 20 minutes', fluid && 'to drink every 15 minutes'].filter(Boolean).join(' and ');
  const all = [carbs && `${Math.round(carbs * hours)} g of carbs`,
    fluid && `${((fluid * hours) / 1000).toFixed(1)} litres`].filter(Boolean).join(' and ');
  return `The ride reminds you ${every}. Have about ${all} ready.`;
}

function temperatureField(celsius: number, imperial: boolean, set: (celsius: number) => void): HTMLElement {
  const shown = (c: number) => Math.round(imperial ? c * 1.8 + 32 : c);
  return numberField(`Temperature (°${imperial ? 'F' : 'C'})`, shown(celsius), shown(TEMP_RANGE.min), shown(TEMP_RANGE.max),
    (v) => set(imperial ? (v - 32) / 1.8 : v));
}

type Chart = (title: string, detail: string, draw: (canvas: HTMLCanvasElement) => void) => HTMLElement;

/** The ride against the plan it followed: its time, and where the watts were over or under. */
export function pacingResult(ride: Ride, chart: Chart): HTMLElement | null {
  const { pacing: plan, finish } = ride;
  if (!plan || ride.turned) return null;
  const review = reviewPacing(ride, fmt.distUnit() === 'mi' ? 1609.344 : 1000);
  const share = (x: number) => `${Math.round(x * 100)}%`;
  const head = [
    h('strong', {}, `Pacing plan: ${fmt.time(plan.seconds)} at ${plan.effort}% of FTP`),
    h('p', {}, !finish ? 'You stopped before the finish.'
      : `You finished ${fmt.time(Math.abs(finish.seconds - plan.seconds))} ${finish.seconds > plan.seconds ? 'slower'
      : 'faster'} than planned.`),
    plan.raceDay ? h('p', {}, `In the race-day weather you entered, the plan takes ${fmt.time(plan.raceDay.seconds)}.`) : null,
  ];
  if (!review) return h('div', { class: 'workout-result' }, ...head);
  const { trace } = review;
  return h('div', { class: 'workout-result pacing-review' }, ...head,
    h('p', {}, `You were close to the target ${share(review.on)} of the time, over it ${share(review.over)} and under it ${share(review.under)}. ${hardest(review.parts)}`),
    h('p', {}, `Counting hard stretches for more, you rode ${Math.round(review.normalRidden)} W. The plan asked for ${Math.round(review.normalAsked)} W.`),
    h('div', { class: 'traces' }, chart('Power against the plan', 'the white line is the target',
      (v) => drawTrace(v, trace.d, trace.ridden, '#ffc22e', trace.asked))),
    h('details', { open: true }, h('summary', {}, 'Stretch by stretch'), h('table', {},
      h('thead', {}, h('tr', {}, ...['Stretch', 'Planned', 'Ridden', 'Difference'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...review.parts.map((p) => {
        const off = Math.round(p.ridden) - Math.round(p.asked);
        return h('tr', {}, h('td', {}, stretch(p)), h('td', {}, `${Math.round(p.asked)} W`), h('td', {}, `${Math.round(p.ridden)} W`),
          h('td', { class: matters(p) ? (off > 0 ? 'high' : 'low') : '' }, `${off > 0 ? '+' : off < 0 ? '−' : ''}${Math.abs(off)} W`));
      })))));
}

const stretch = (p: ReviewPart) => `${fmt.dist(p.from)} to ${fmt.distU(p.to)}`;
const matters = (p: ReviewPart) => Math.abs(p.ridden - p.asked) > Math.max(5, p.asked * 0.05);

/** Names the stretches furthest over and under, when they are worth naming. */
function hardest(parts: ReviewPart[]): string {
  const by = parts.filter(matters).sort((a, b) => (a.ridden - a.asked) - (b.ridden - b.asked));
  const under = by.at(0);
  const over = by.at(-1);
  return [
    over && over.ridden > over.asked && `You went furthest over from ${stretch(over)}.`,
    under && under.ridden < under.asked && `You fell furthest short from ${stretch(under)}.`,
  ].filter(Boolean).join(' ') || 'No stretch was far off.';
}
