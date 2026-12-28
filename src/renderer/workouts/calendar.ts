import {
  addDays, dateOf, layOut, mondayOf, moveRide, planOf, rideKey, ridesMissed, USUAL_WEEKDAYS, type PlanProgress,
} from '../../shared/plans';
import type { Workout } from '../../shared/workout';
import { LIBRARY } from '../../shared/workoutLibrary';
import { h } from '../ui/dom';
import { shortDay, WEEKDAYS } from './words';

export interface CalendarOptions {
  progress: PlanProgress;
  today: string;
  /** The week to show, counted from this one. */
  week: number;
  turn(by: number): void;
  change(next: PlanProgress): void;
  show(workoutId: string): void;
}

interface PlannedRide { key: string; workout: Workout }

/** One week of the plan, day by day. Rides can be dragged, or moved with their arrows. */
export function calendar(o: CalendarOptions): HTMLElement {
  const { progress: p, today, week, turn } = o;
  const monday = addDays(mondayOf(today), week * 7);
  const rides: PlannedRide[] = planOf(p)!.weeks
    .flatMap((w, i) => w.rides.map((id, j) => ({ key: rideKey(i, j), workout: LIBRARY.find((x) => x.id === id)! })))
    .filter((r) => !p.skipped?.includes(r.key));
  const missed = ridesMissed(p, today).length;
  return h('div', { class: 'calendar' },
    h('div', { class: 'calendar-head' },
      h('button', { 'aria-label': 'The week before', onClick: () => turn(-1) }, '‹'),
      h('strong', {}, week === 0 ? 'This week' : week === 1 ? 'Next week' : `Week of ${shortDay(monday)}`),
      h('button', { 'aria-label': 'The week after', onClick: () => turn(1) }, '›'),
      missed && !p.race ? h('span', { class: 'missed-note' }, `${missed === 1 ? '1 ride was' : `${missed} rides were`} not ridden.`,
        h('button', { onClick: () => o.change(layOut(p, p.weekdays ?? USUAL_WEEKDAYS, today)) }, 'Carry on from today')) : null),
    h('div', { class: 'days' }, ...WEEKDAYS.map((name, d) => dayBox(o, rides, addDays(monday, d), name))));
}

function dayBox(o: CalendarOptions, rides: PlannedRide[], day: string, name: string): HTMLElement {
  const { progress: p, today } = o;
  const open = day >= today && !(p.race && day >= p.race.date);
  const box: HTMLElement = h('div', {
    class: day === today ? 'day now' : 'day', 'aria-label': shortDay(day), role: 'group',
    onDragover: (e: DragEvent) => { if (open) { e.preventDefault(); box.classList.add('over'); } },
    onDragleave: () => box.classList.remove('over'),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const key = e.dataTransfer!.getData('text/plain');
      if (open && rides.some((r) => r.key === key) && !p.done.includes(key)) o.change(moveRide(p, key, day));
    },
  },
  h('span', {}, `${name.slice(0, 3)} ${dateOf(day).getDate()}`),
  p.race?.date === day ? h('strong', { class: 'race-day' }, p.race.name || 'Race day') : null,
  ...rides.filter((r) => p.days![r.key] === day).map((r) => rideCard(o, r, day)));
  return box;
}

function rideCard({ progress: p, today, change, show }: CalendarOptions, { key, workout }: PlannedRide, day: string): HTMLElement {
  const done = p.done.includes(key);
  const move = (sign: string, title: string, to: string, disabled: boolean) => h('button', {
    disabled, title, 'aria-label': `${workout.name}, ${title.toLowerCase()}`, onClick: () => change(moveRide(p, key, to)),
  }, sign);
  const next = addDays(day, 1);
  return h('div', {
    class: done ? 'day-ride done' : day < today ? 'day-ride missed' : 'day-ride', draggable: done ? 'false' : 'true',
    onDragstart: (e: DragEvent) => e.dataTransfer!.setData('text/plain', key),
  },
  h('button', { class: 'plain', onClick: () => show(workout.id) }, workout.name),
  done ? h('span', {}, 'Done') : h('span', { class: 'row' },
    move('←', 'A day earlier', addDays(day, -1), day <= today),
    move('→', 'A day later', day < today ? today : next, !!p.race && next >= p.race.date)));
}
