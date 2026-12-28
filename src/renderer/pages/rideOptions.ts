import { PACE_RANGE } from '../../shared/pace';
import type { BoardEntry } from '../../shared/rides';
import type { Segment } from '../../shared/segments';
import { type SeasonChoice, SEASONS } from '../../shared/timeOfYear';
import { type WeatherChoice, WEATHERS } from '../../shared/weather';
import { fmt, h, numberField, selectField } from '../ui/dom';
import type { App } from './app';
import { showBoard } from './boards';
import { trainerHint, trainerReady } from './trainer';

/** What a group of pace partners can hold, in W/kg. */
const PACES = Array.from({ length: Math.round((PACE_RANGE.max - PACE_RANGE.min) / PACE_RANGE.step) + 1 },
  (_, i) => Math.round((PACE_RANGE.min + i * PACE_RANGE.step) * 10) / 10);

/** Who rides with you. */
export function companyFields({ settings, save }: App, racing: boolean): HTMLElement[] {
  const { paceWkg, riderKg, bots } = settings;
  const paces = PACES.map((wkg) => ({ id: String(wkg), name: `${wkg.toFixed(1)} W/kg (${Math.round(wkg * riderKg)} W)` }));
  return [
    selectField('Pace partners', [{ id: '0', name: 'None' }, ...paces], String(paceWkg), (v) => void save({ paceWkg: Number(v) }),
      { disabled: racing }),
    numberField(racing ? 'Riders in the race' : 'Other riders on the road', bots, 0, 40, (v) => void save({ bots: v })),
  ];
}

export const weatherField = ({ settings, save }: App): HTMLElement =>
  selectField<WeatherChoice>('Weather', [...WEATHERS, { id: 'surprise', name: 'Surprise me' }], settings.weather,
    (weather) => void save({ weather }));

export const seasonField = ({ settings, save }: App): HTMLElement =>
  selectField<SeasonChoice>('Time of year', [{ id: 'date', name: 'Same as outside' }, ...SEASONS], settings.timeOfYear,
    (timeOfYear) => void save({ timeOfYear }));

export const paceInUse = ({ settings }: App) => settings.paceWkg > 0 && `pace partners at ${settings.paceWkg.toFixed(1)} W/kg`;
export const seasonInUse = ({ settings }: App) =>
  settings.timeOfYear !== 'date' && SEASONS.find((x) => x.id === settings.timeOfYear)!.name.toLowerCase();

/** The buttons to set off. */
export const goRow = (app: App): HTMLElement => h('div', { class: 'go' },
  h('button', { class: 'primary large', disabled: !trainerReady(app), onClick: () => void app.start(false) }, 'Ride'),
  h('button', { onClick: () => void app.start(true) }, 'Try without a trainer'),
  trainerHint(app));

/** Climbs and sprints with your best times. `where` says where each one is. */
export function segmentList(app: App, segments: Segment[], boards: Map<string, BoardEntry[]>, where: (s: Segment) => string): HTMLElement {
  const row = (s: Segment) => {
    const board = boards.get(s.id);
    return h('li', { class: s.kind }, h('button', { title: 'Show your leaderboard', onClick: () => showBoard(app, s, board ?? []) },
      h('strong', {}, s.name),
      h('span', {}, `${where(s)}${fmt.distU(s.end - s.start)} at ${fmt.pct(s.avgGrade)}`),
      h('b', {}, board ? fmt.time(board[0].seconds) : 'No time yet'),
      board ? h('em', {}, board.length === 1 ? '1 effort' : `best of ${board.length}`) : null));
  };
  return h('div', { class: 'segments' }, h('h3', {}, 'Climbs and sprints'),
    h('ul', {}, ...(segments.length ? segments.map(row) : [h('li', {}, 'This route is too short or flat for segments.')])));
}
