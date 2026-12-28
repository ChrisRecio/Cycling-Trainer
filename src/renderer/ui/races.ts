import type { Course } from '../../shared/course';
import { RACE_LEVELS, type RaceLevel } from '../../shared/race';
import { meetings, RIVALS } from '../../shared/rivals';
import type { RideWithEfforts } from '../../shared/api';
import { newSeason, SEASON_LENGTHS, stageResults, standings, type Season, type SeasonLength } from '../../shared/season';
import { fmt, h } from './dom';

export interface RacesHost {
  season(): Season | null;
  saveSeason(s: Season): Promise<void>;
  rides(): RideWithEfforts[];
  courses(): Course[];
  riders(): number;
  lapSeconds(c: Course): number;
  /** A trainer is set up. It may still be asleep. */
  trainerReady(): boolean;
  /** What is missing before a ride with the trainer can start. */
  trainerHint(): HTMLElement | null;
  start(stage: number, demo: boolean): void;
  openRide(id: string): void;
  redraw(): void;
  confirm(text: string, label: string, act: () => Promise<void>, keep?: string): void;
}

const record = (behind: number, ahead: number) =>
  (behind === ahead ? `Level at ${behind}` : behind > ahead ? `You lead ${behind} to ${ahead}` : `They lead ${ahead} to ${behind}`);

/** The Races tab: a season of races, and the riders you meet in them. */
export class RacesTab {
  private level: RaceLevel = 'even';
  private length: SeasonLength = 'short';

  constructor(private readonly host: RacesHost) {}

  view(): HTMLElement {
    const season = this.host.season();
    return h('div', { class: 'races-layout' }, season ? this.seasonView(season) : null, this.newView(season), this.rivalsView());
  }

  private newView(old: Season | null): HTMLElement {
    const running = !!old && stageResults(old, this.host.rides()).some((r) => !r);
    const begin = async () => {
      const { host } = this;
      const now = new Date();
      await host.saveSeason(newSeason(host.courses(), (c) => host.lapSeconds(c), this.length, this.level,
        Math.min(RIVALS.length, host.riders()), host.rides(), now.getTime(), now));
      host.redraw();
    };
    return h('section', { class: 'panel' },
      h('h2', {}, old ? 'Start a new season' : 'Race a season'),
      h('p', {}, 'Six races on different routes, always against the same riders. The standings add up everyone\'s time.'),
      h('div', { class: 'options' },
        h('label', {}, 'Field',
          h('select', { onChange: (e: Event) => { this.level = (e.target as HTMLSelectElement).value as RaceLevel; } },
          ...RACE_LEVELS.map((l) => h('option', { value: l.id, selected: l.id === this.level }, l.name)))),
        h('label', {}, 'Length',
          h('select', { onChange: (e: Event) => { this.length = (e.target as HTMLSelectElement).value as SeasonLength; } },
          ...SEASON_LENGTHS.map((l) => h('option', { value: l.id, selected: l.id === this.length }, l.name))))),
      h('button', {
        class: old ? '' : 'primary',
        onClick: () => (running ? this.host.confirm('Start a new season? This one stops here. Its rides stay under Past rides.',
          'Start a new season', begin) : void begin()),
      }, old ? 'Start a new season' : 'Start the season'));
  }

  private seasonView(season: Season): HTMLElement {
    const { host } = this;
    const rides = host.rides();
    const results = stageResults(season, rides);
    const table = standings(season, rides);
    const next = results.findIndex((r) => !r);
    const done = results.filter((r) => r).length;
    const you = table.findIndex((r) => r.you) + 1;
    const course = (i: number) => host.courses().find((c) => c.file.id === season.stages[i].courseId);
    const c = next < 0 ? undefined : course(next);
    const stage = season.stages[next];
    return h('section', { class: 'panel season' },
      h('h2', {}, next < 0 ? `Season finished: you are ${fmt.place(you)} of ${table.length}`
        : `Race ${next + 1} of ${season.stages.length}: ${stage.courseName}`),
      c ? h('p', {}, `${fmt.distU(c.lapLength * stage.laps)}${stage.laps > 1 ? ` in ${stage.laps} laps`
        : ''}, ${fmt.height(c.gainPerLap * stage.laps)} of climbing. ${RACE_LEVELS.find((l) => l.id === season.level)!.name}, ${season.riders.length} riders.`) : null,
      c ? h('div', { class: 'row' },
        h('button', { class: 'primary large', disabled: !host.trainerReady(), onClick: () => host.start(next, false) }, 'Race'),
        h('button', { onClick: () => host.start(next, true) }, 'Try without a trainer'),
        host.trainerHint()) : null,
      next >= 0 ? h('p', { class: 'small' },
        'The first time you finish a race counts. A race you stop early, or try without a trainer, does not.') : null,
      h('div', { class: 'season-tables' },
        h('div', {}, h('h3', {}, 'Races'), h('table', {}, h('tbody', {}, ...season.stages.map((s, i) => {
          const r = results[i];
          return h('tr', { class: i === next ? 'gold' : '' }, h('td', {}, String(i + 1)),
            h('td', {}, s.courseName, s.laps > 1 ? `, ${s.laps} laps` : ''),
            h('td', {}, r ? `${fmt.place(r.place)} of ${r.of}` : i === next ? 'Next' : ''),
            h('td', {}, r ? h('button', { onClick: () => host.openRide(r.rideId) }, 'Results') : null));
        })))),
        done ? h('div', {}, h('h3', {}, `Standings after ${done === 1 ? '1 race' : `${done} races`}`), h('table', {},
          h('thead', {}, h('tr', {}, ...['', 'Rider', 'Total time', 'Behind', 'Wins'].map((t) => h('th', {}, t)))),
          h('tbody', {}, ...table.map((r, i) => h('tr', { class: r.you ? 'gold' : '' }, h('td', {}, fmt.place(i + 1)), h('td', {}, r.name),
            h('td', {}, fmt.time(r.seconds)), h('td', {}, i ? fmt.gap(r.seconds - table[0].seconds) : ''),
              h('td', {}, r.wins ? String(r.wins) : '')))))) : null));
  }

  private rivalsView(): HTMLElement {
    const met = meetings(this.host.rides());
    const list = [...RIVALS].sort((a, b) => (met.get(b.name)?.length ?? 0) - (met.get(a.name)?.length ?? 0));
    return h('section', { class: 'panel' },
      h('h2', {}, 'Your rivals'),
      h('p', {}, 'The same riders turn up whenever you race. Beat one, and they train for the next time and attack before the finish.'),
      h('table', {},
        h('thead', {}, h('tr', {}, ...['Rider', 'What to expect', 'Against you', 'Last race'].map((t) => h('th', {}, t)))),
        h('tbody', {}, ...list.map((r) => {
          const races = met.get(r.name) ?? [];
          const behind = races.filter((m) => m.gap > 0).length;
          const last = races[0];
          return h('tr', {}, h('td', {}, h('strong', {}, r.name)), h('td', {}, h('b', {}, r.style.name), `. ${r.style.about}`),
            h('td', {}, last ? record(behind, races.length - behind) : 'Not met yet'),
            h('td', {}, last ? `${fmt.time(Math.abs(last.gap))} ${last.gap > 0 ? 'behind' : 'ahead of'} you, ${last.courseName}` : ''));
        }))));
  }
}
