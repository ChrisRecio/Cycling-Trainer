import type { Adjustment, Change } from '../../shared/adapt';
import { dateOf, type PlanProgress } from '../../shared/plans';
import { RACE_KINDS, RACE_WEEKS, type RaceKind } from '../../shared/racePlan';
import { LIBRARY } from '../../shared/workoutLibrary';
import { h } from './dom';

export interface RaceForm { name: string; date: string; kind: RaceKind }

const dayName = (day: string) => dateOf(day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
export const raceDate = (day: string) => dateOf(day).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const nameOf = (id: string) => LIBRARY.find((w) => w.id === id)?.name ?? id;

/** What the plan needs to know about the race. */
export function raceFields(form: RaceForm, changed: () => void): HTMLElement {
  const name = h('input', { type: 'text', maxlength: 60, value: form.name, placeholder: 'Ironman Lake Placid',
    onChange: () => { form.name = name.value; changed(); } });
  const date = h('input', { type: 'date', value: form.date, onChange: () => { form.date = date.value; changed(); } });
  const kind = h('select', { onChange: () => { form.kind = kind.value as RaceKind; changed(); } },
    ...Object.entries(RACE_KINDS).map(([k, text]) => h('option', { value: k, selected: k === form.kind }, text)));
  return h('div', { class: 'options' }, h('label', {}, 'Name of the race', name), h('label', {}, 'Race date', date),
    h('label', {}, 'Kind of race', kind));
}

/** What stands in the way of a plan, or how it will look. */
export function raceOutlook(form: RaceForm, plan: PlanProgress | null, enoughDays: boolean): string {
  if (!enoughDays) return '';
  if (!form.date) return 'Choose the date of your race, and the plan is built back from it.';
  if (!plan) return `The race is too soon for a plan. It needs at least ${RACE_WEEKS.min} weeks, race week included.`;
  return `${plan.weeks!.length} weeks, from ${raceDate(plan.race!.start)} to ${raceDate(form.date)}.`;
}

function changeText(c: Change): string {
  const what = `${nameOf(c.workoutId)}, ${dayName(c.day)}`;
  return c.to.kind === 'moved' ? `${what}, moves to ${dayName(c.to.day)}` : c.to.kind === 'swapped'
    ? `${what}, becomes ${nameOf(c.to.workoutId)}` : `${what}, is left out`;
}
const MOST_SHOWN = 4;

/** A change to the plan with its reason. Nothing happens until the rider answers. */
export function adjustmentCard(a: Adjustment, accept: () => void, leave: () => void): HTMLElement {
  const more = a.changes.length - MOST_SHOWN;
  return h('div', { class: 'panel adjustment' },
    h('strong', {}, 'Change your plan?'),
    h('p', {}, a.reason),
    h('ul', {}, ...a.changes.slice(0, more > 1 ? MOST_SHOWN : undefined).map((c) => h('li', {}, changeText(c))),
      more > 1 ? h('li', {}, `${more} more changes in the weeks after`) : null),
    h('div', { class: 'row' }, h('button', { class: 'primary', onClick: accept }, 'Change the plan'),
      h('button', { onClick: leave }, 'Leave it as it is')));
}
