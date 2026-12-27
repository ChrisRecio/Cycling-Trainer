import { DEFAULT_SETTINGS, RIDE_NUMBERS, type Api, type RecoveredRide, type RideWithEfforts, type SavedDevice, type Settings, type UpdateStatus } from '../shared/api';
import { BIKES, type BikeId, botBike } from '../shared/bikes';
import type { Course, CourseFile, CourseKind } from '../shared/course';
import { PACE_RANGE } from '../shared/pace';
import { PacingPlan } from '../shared/pacing';
import { stepSpeed } from '../shared/physics';
import { hasWords, lastSetup, recentCourses, type RideSetup } from '../shared/quickStart';
import { cleanConditions, type Conditions } from '../shared/raceDay';
import { raceEffort, RACE_LEVELS, type RaceLevel, type RaceRecord, type RaceSetup } from '../shared/race';
import { rivalOf, startList } from '../shared/rivals';
import { seasonEntries } from '../shared/season';
import { HAIRS, HELMETS, JERSEYS, SKINS, type RiderLook } from '../shared/riderLook';
import type { PictureRecord } from '../shared/frames';
import { caloriesFor, Ghost, leaderboards, placeOf, interpolate, routeTimes, rideTotals, ridden, sectionTimes, type BoardEntry, type Ride } from '../shared/rides';
import { sectionBetween, sectionChoices, SHORTEST, type Section } from '../shared/section';
import { finishOf, RideSession } from '../shared/session';
import { findSegments, type Segment } from '../shared/segments';
import { dayOf } from '../shared/plans';
import { asRidden, openCourse, Roads, Trail } from '../shared/roads';
import { suggestRide } from '../shared/suggest';
import { ftpShown, rideStats } from '../shared/training';
import { LIBRARY } from '../shared/workoutLibrary';
import { CUES } from '../shared/cues';
import { VOLUMES } from '../shared/sounds';
import { Devices, type Link } from './devices';
import { dot, drawMap, drawNetwork, drawStretch, drawProfile, drawSteps, drawTrace } from './ui/charts';
import { canReplay } from '../shared/replay';
import { pickSeason, SEASONS, type SeasonChoice } from '../shared/timeOfYear';
import { pickWeather, WEATHERS, type WeatherChoice } from '../shared/weather';
import { FTP_RANGE, onTarget, WorkoutRun, type StepResult, type Workout } from '../shared/workout';
import { fmt, h, numberField, percentField, setUnits } from './ui/dom';
import { garminPanel, garminRide, startGarmin } from './ui/garmin';
import { pacingCard, pacingField, pacingResult } from './ui/pacing';
import { RacesTab } from './ui/races';
import { RouteMap } from './ui/routeMap';
import { openReplay } from './ui/replay';
import { remotePanel, startRemote } from './ui/remote';
import { RiderPreview } from './ui/riderPreview';
import { RideScreen } from './ui/rideScreen';
import { driftResult } from './ui/drift';
import { rideCurve } from './ui/powerCurve';
import { goalText, trainingView } from './ui/training';
import { localVoices, onVoices, pickVoice, Voice } from './ui/voice';
import { WorkoutsTab } from './ui/workouts';
import { loadAhead, loadWorld, type WorldAssets } from './world/world';

declare global { interface Window { api: Api; reconnectBle: (kind: SavedDevice['kind']) => Promise<void> } }

type Tab = 'ride' | 'races' | 'workouts' | 'devices' | 'history' | 'settings';
const TABS: [Tab, string][] = [['ride', 'Ride'], ['races', 'Races'], ['workouts', 'Workouts'], ['devices', 'Trainer and sensors'], ['history', 'Past rides'], ['settings', 'Settings']];
const LINK_TEXT: Record<Link, string> = { none: 'Not set up', searching: 'Searching…', live: 'Connected', lost: 'No signal' };
const linkText = (kind: SavedDevice['kind']) => (kind === 'heartRate' && devices.link[kind] === 'lost' ? 'No heartbeat' : LINK_TEXT[devices.link[kind]]);

let settings: Settings;
let courses: Course[] = [];
let rides: RideWithEfforts[] = [];
let devices: Devices;
let tab: Tab = 'ride';
let riding: RideScreen | null = null;
let loading = false;
/** The summary stays up until it is closed, even when a sensor goes quiet behind it. */
let summaryOpen = false;
let update: UpdateStatus = { state: 'off' };
const workouts = new WorkoutsTab({
  rides: () => rides,
  settings: () => settings,
  saveFtp: (ftp) => save({ ftp }),
  courses: () => courses, course: () => course(), selectCourse: (c) => selectCourse(c),
  trainerReady: () => trainerReady(),
  trainerHint: () => trainerHint(),
  start: (w, demo) => void startRide(demo, w),
  redraw: () => render(), whenShown: (fn) => whenShown(fn),
  confirm: (text, label, act) => confirmDelete(text, label, act), notice: (text) => notice(text),
});
const races = new RacesTab({
  season: () => settings.season, saveSeason: (season) => save({ season }),
  rides: () => rides, courses: () => courses.filter((c) => !c.endless), riders: () => settings.bots || DEFAULT_SETTINGS.bots, lapSeconds: (c) => estimateLap(c),
  trainerReady: () => trainerReady(), trainerHint: () => trainerHint(),
  start: (stage, demo) => {
    const { courseId, laps } = settings.season!.stages[stage];
    selectCourse(courses.find((c) => c.file.id === courseId)!);
    choice.laps = laps;
    void startRide(demo, undefined, undefined, stage);
  },
  openRide: (id) => void openPastRide(id, 'races'),
  redraw: () => render(), confirm: (text, label, act) => confirmDelete(text, label, act, 'Keep this one'),
});
/** `finish` is null for the end of the last lap. */
const choice = { courseId: '', laps: 1, start: 0, finish: null as number | null, ghostId: '', race: '' as RaceLevel | '', pacing: 0, rehearse: false, place: 0, way: 0 };
const root = document.getElementById('app')!;
/** What the list of routes is narrowed to. `minutes` is the most a lap may take; 0 for any. */
const find = { words: '', minutes: 0 };
/** The options that rarely change are unfolded. */
let moreOpen = false;

/** The course to show when none was chosen, or the chosen one is gone. */
const firstCourse = () => courses.find((c) => c.file.id === 'ironman-lake-placid') ?? courses[0];
const course = () => courses.find((c) => c.file.id === choice.courseId) ?? firstCourse();

function selectCourse(c: Course): void {
  choice.courseId = c.file.id;
  choice.laps = c.usualLaps;
  choice.start = 0;
  choice.finish = null;
  choice.ghostId = '';
  choice.pacing = 0;
  choice.rehearse = false;
  choice.place = 0;
  choice.way = 0;
}

/** What the rider chose to ride of a course. */
const chosen = (c: Course): Section => ({ start: choice.start, finish: finishOf(c, choice.laps, choice.finish ?? undefined) });
const isPart = (c: Course, s: Section) => s.start > 0 || s.finish < c.lapLength * choice.laps - 0.5;
function choose(c: Course, { start, finish }: Section): void {
  choice.start = start;
  choice.finish = finish < c.lapLength * choice.laps - 0.5 ? finish : null;
}
const partText = (s: Section) => `${fmt.dist(s.start)} to ${fmt.distU(s.finish)}`;

async function save(patch: Partial<Settings>): Promise<void> {
  // Taken over at once, so a second change made before the first is on disk does not undo it.
  const mine = settings = { ...settings, ...patch };
  const clean = await window.api.saveSettings(mine);
  if (settings === mine) settings = clean;
  setUnits(settings.units);
  devices.setSettings(settings);
}

/* ---------- frame ---------- */

let stale = false;
let pressing = false;
/** The field whose value has been handed over, though the cursor may still be in it. */
let committed: EventTarget | null = null;

/** A redraw now would throw away what is being typed, or take a button from under the pointer. */
function busy(): boolean {
  const at = document.activeElement;
  return pressing || (at !== committed && !!at?.matches('main :is(input:not([type=checkbox], [type=search]), select)'));
}

/** Redraw for something the rider did not do, such as a sensor waking up. */
function refresh(): void {
  if (!busy()) return render();
  stale = true;
  renewLinks();
}

function renewLinks(): void { root.querySelector('.links')?.replaceWith(links()); }

function watchTyping(): void {
  // A click arrives just after the button is let go, so wait for it to be dealt with.
  const catchUp = () => setTimeout(() => { if (stale && !busy()) render(); });
  root.addEventListener('focusin', () => { committed = null; });
  root.addEventListener('input', () => { committed = null; });
  root.addEventListener('change', (e) => { committed = e.target; catchUp(); });
  root.addEventListener('focusout', catchUp);
  window.addEventListener('pointerdown', () => { pressing = true; });
  for (const over of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(over, () => { pressing = false; catchUp(); });
}

let shownTab: Tab | null = null;
function render(): void {
  if (riding || loading || summaryOpen) return;
  stale = false;
  if (tab !== 'settings') preview.close();
  const body = { ride: () => drawing?.el ?? rideTab(), races: () => races.view(), workouts: () => workouts.view(), devices: devicesTab, history: historyTab, settings: settingsTab }[tab]();
  // Searching goes on through a redraw.
  const at = document.activeElement;
  const searching = at instanceof HTMLInputElement && at.type === 'search' ? [at.selectionStart, at.selectionEnd] as const : null;
  const scrolled = shownTab === tab ? root.querySelector('.course-list')?.scrollTop ?? 0 : 0;
  shownTab = tab;
  root.replaceChildren(
    h('header', {},
      h('h1', {}, 'Cycling Trainer', h('span', { class: 'version' }, window.api.version)),
      h('nav', {}, ...TABS.map(([id, name]) => h('button', {
        class: id === tab ? 'tab on' : 'tab', 'aria-current': id === tab ? 'page' : undefined, onClick: () => go(id),
      }, name))),
      links()),
    h('main', { class: tab }, body));
  // Choosing something redraws the page, so keep a long list where it was.
  const list = root.querySelector('.course-list');
  if (list) list.scrollTop = scrolled;
  const search = searching && root.querySelector<HTMLInputElement>('input[type=search]');
  if (search) {
    search.focus({ preventScroll: true });
    search.setSelectionRange(...searching);
  }
  root.dispatchEvent(new Event('shown'));
}

const links = () => h('div', { class: 'links' },
  update.state === 'ready' ? h('button', { class: 'chip ready', onClick: () => void window.api.installUpdate() }, `Restart to update to ${update.version}`) : null,
  linkChip('trainer', 'Trainer'), linkChip('heartRate', 'Heart rate'));

function go(next: Tab): void {
  const leaving = tab;
  tab = next;
  if (leaving === 'devices' && next !== 'devices') void devices.connectAnt();
  render();
}

function linkChip(kind: SavedDevice['kind'], name: string): HTMLElement {
  return h('button', { class: `chip ${devices.link[kind]}`, onClick: () => (kind === 'trainer' ? toTrainer() : go('devices')) }, `${name}: ${linkText(kind)}`);
}

/** Draw once the element is on the page and has a size. */
function whenShown(fn: () => void): void { root.addEventListener('shown', fn, { once: true }); }

function notice(text: string): void {
  const d = h('dialog', {}, h('p', {}, text), h('button', { class: 'primary', onClick: () => d.close() }, 'OK'));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

function confirmDelete(text: string, label: string, act: () => Promise<void>, keep = 'Keep it'): void {
  const d = h('dialog', {}, h('p', {}, text), h('div', { class: 'row' },
    h('button', { onClick: () => d.close() }, keep),
    h('button', { class: 'danger', onClick: () => { d.close(); void act(); } }, label)));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

/** All your efforts on one segment, fastest first. */
function showBoard(segment: Segment, board: BoardEntry[], current = ''): void {
  showTimes(segment.name, `${segment.kind === 'climb' ? 'Climb' : 'Sprint'}, ${fmt.distU(segment.end - segment.start)} at ${fmt.pct(segment.avgGrade)}`,
    board, current, 'No times yet. Ride the whole segment from its start to get on the board.', true);
}

/** All your times for the same part of a course. */
function showPart(c: Course, part: Section, board: BoardEntry[], current = ''): void {
  showTimes(c.file.name, `Part of the course, ${partText(part)}`, board, current, '', false);
}

const lapsText = (n: number) => (n === 1 ? '1 lap' : `${n} laps`);
/** All your times for a whole route. */
function showRoute(c: Course, laps: number, board: BoardEntry[], current = ''): void {
  showTimes(c.file.name, `Whole route${c.maxLaps > 1 ? `, ${lapsText(laps)}` : ''}, ${fmt.distU(c.lapLength * laps)}`,
    board, current, 'No times yet. Ride from the start line to the finish to get on the board.', false);
}

function showTimes(title: string, detail: string, board: BoardEntry[], current: string, empty: string, showLap: boolean): void {
  const d = h('dialog', { class: 'board' },
    h('h2', {}, title),
    h('p', { class: 'small' }, detail),
    board.length ? h('div', { class: 'board-rows' }, h('table', {},
      h('thead', {}, h('tr', {}, ...['', 'Time', 'Behind', 'Avg watts', 'Avg bpm', ...(showLap ? ['Lap'] : []), 'Date', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...board.map((e) => h('tr', { class: e.rideId === current ? 'current' : undefined },
        h('td', {}, fmt.place(placeOf(e.seconds, board.map((x) => x.seconds)))), h('td', {}, h('b', {}, fmt.time(e.seconds))),
        h('td', {}, e === board[0] ? '' : fmt.gap(e.seconds - board[0].seconds)),
        h('td', {}, e.avgPower ? String(e.avgPower) : '--'), h('td', {}, e.avgHr ? String(e.avgHr) : '--'),
        showLap ? h('td', {}, String(e.lap + 1)) : null, h('td', {}, fmt.date(e.startedAt)),
        h('td', {}, e.rideId === current ? 'This ride' : summaryOpen ? '' : h('button', { onClick: () => { d.close(); void openPastRide(e.rideId, 'ride'); } }, 'Open ride')))))))
      : h('p', {}, empty),
    h('button', { class: 'primary', onClick: () => d.close() }, 'Close'));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

/* ---------- ride tab ---------- */

const estimates = new Map<string, number>();
const estimateLap = (c: Course): number => estimate(c, { start: 0, finish: c.lapLength });
/** Seconds the ride takes at an easy effort. */
function estimate(c: Course, { start, finish }: Section): number {
  const power = settings.ftp * 0.7;
  const key = `${c.file.id}/${start}/${finish}/${power}/${settings.riderKg}/${settings.bikeKg}/${settings.cda}/${settings.crr}`;
  let t = estimates.get(key);
  if (t === undefined) {
    let v = 5;
    t = 0;
    for (let d = start; d < finish; t += 1) {
      v = stepSpeed(settings, { speed: v, power, grade: c.gradeAt(d), elevation: c.elevation(d), maxSpeed: c.safeSpeedAt(d), draft: 1 }, 1);
      d += Math.max(0.5, v);
    }
    estimates.set(key, t);
  }
  return t;
}

const GROUPS: [CourseKind | undefined, string][] = [[undefined, 'Your own routes'], ['roads', 'Choose your way'], ['race', 'Race courses'], ['flat', 'Flat'], ['rolling', 'Rolling'], ['climb', 'Climbs']];

const LAP_TIMES = [0, 30, 60, 90, 120];

function courseList(c: Course): HTMLElement {
  const recent = recentCourses(rides, courses);
  const groups: [string, Course[]][] = [
    ['Ridden lately', recent],
    ...GROUPS.map(([kind, title]): [string, Course[]] => [title, courses.filter((x) => x.file.kind === kind && !recent.includes(x))]),
  ];
  const open = (x: Course) => { selectCourse(x); void save({ courseId: x.file.id }); render(); };
  const item = (x: Course) => h('button', { class: x === c ? 'course on' : 'course', onClick: () => open(x) },
    h('strong', {}, x.file.name), x instanceof Roads ? null : h('em', { title: `At ${Math.round(settings.ftp * 0.7)} W` }, fmt.about(estimateLap(x))), h('span', {}, x.file.location),
    h('span', {}, x instanceof Roads ? roadsText(x) : `${fmt.distU(x.lapLength)}${x.maxLaps > 1 ? ' a lap' : ''}, ${fmt.height(x.gainPerLap)} up`));
  const shown = groups.filter(([, list]) => list.length).map(([title, list]) => ({ title: h('h3', {}, title), items: list.map((x) => ({ x, el: item(x) })) }));
  const none = h('p', { class: 'small', role: 'status' }, 'No route fits. ', h('button', { onClick: () => { showAllRoutes(); render(); } }, 'Show all'));
  const fits = (x: Course) => hasWords(`${x.file.name} ${x.file.location}`, find.words) && (!find.minutes || x instanceof Roads || estimateLap(x) <= find.minutes * 60);
  /** Hides what does not fit, without a redraw that would interrupt the typing. */
  const narrow = () => {
    for (const { title, items } of shown) {
      for (const { x, el } of items) el.hidden = !fits(x);
      title.hidden = items.every(({ el }) => el.hidden);
    }
    none.hidden = shown.some(({ title }) => !title.hidden);
  };
  narrow();
  return h('aside', { class: 'course-list' },
    h('div', { class: 'find' },
      h('input', { type: 'search', placeholder: 'Find a route', 'aria-label': 'Find a route', value: find.words,
        onInput: (e: Event) => { find.words = (e.target as HTMLInputElement).value; narrow(); },
        onKeydown: (e: KeyboardEvent) => {
          const first = e.key === 'Enter' && shown.flatMap(({ items }) => items).find(({ el }) => !el.hidden);
          if (first) open(first.x);
        } }),
      h('select', { 'aria-label': 'Time for a lap', onChange: (e: Event) => { find.minutes = Number((e.target as HTMLSelectElement).value); narrow(); } },
        ...LAP_TIMES.map((m) => h('option', { value: m, selected: m === find.minutes }, m ? `Up to ${fmt.about(m * 60)} a lap` : 'Laps of any length')))),
    none,
    ...shown.flatMap(({ title, items }) => [title, ...items.map(({ el }) => el)]),
    h('h3', {}, 'Add a route'),
    h('button', { onClick: drawRoute }, 'Draw a route…'),
    h('button', { onClick: () => void importGpx() }, 'Import a GPX route…'));
}

function showAllRoutes(): void { Object.assign(find, { words: '', minutes: 0 }); }

/** Shows a route that was just added, whatever the list was narrowed to. */
function showNewRoute(c: Course): void {
  showAllRoutes();
  selectCourse(c);
  void save({ courseId: c.file.id });
}

/** Climbs and sprints with your best times. `where` says where each one is. */
function segmentList(segments: Segment[], boards: Map<string, BoardEntry[]>, where: (s: Segment) => string): HTMLElement {
  return h('div', { class: 'segments' }, h('h3', {}, 'Climbs and sprints'),
    h('ul', {}, ...(segments.length ? segments.map((s) => h('li', { class: s.kind }, h('button', { title: 'Show your leaderboard', onClick: () => showBoard(s, boards.get(s.id) ?? []) },
      h('strong', {}, s.name),
      h('span', {}, `${where(s)}${fmt.distU(s.end - s.start)} at ${fmt.pct(s.avgGrade)}`),
      h('b', {}, boards.has(s.id) ? fmt.time(boards.get(s.id)![0].seconds) : 'No time yet'),
      boards.has(s.id) ? h('em', {}, boards.get(s.id)!.length === 1 ? '1 effort' : `best of ${boards.get(s.id)!.length}`) : null))) : [h('li', {}, 'This route is too short or flat for segments.')])));
}

/** Who rides with you. */
const companyFields = (racing: boolean): HTMLElement[] => [
        h('label', {}, 'Pace partners',
          h('select', { disabled: racing, onChange: (e: Event) => void save({ paceWkg: Number((e.target as HTMLSelectElement).value) }) },
            h('option', { value: 0 }, 'None'),
            ...Array.from({ length: Math.round((PACE_RANGE.max - PACE_RANGE.min) / PACE_RANGE.step) + 1 }, (_, i) => {
              const wkg = Math.round((PACE_RANGE.min + i * PACE_RANGE.step) * 10) / 10;
              return h('option', { value: wkg, selected: settings.paceWkg === wkg }, `${wkg.toFixed(1)} W/kg (${Math.round(wkg * settings.riderKg)} W)`);
            }))),
        numberField(racing ? 'Riders in the race' : 'Other riders on the road', settings.bots, 0, 40, (v) => void save({ bots: v }))];

const weatherField = (): HTMLElement =>
  h('label', {}, 'Weather', h('select', { onChange: (e: Event) => void save({ weather: (e.target as HTMLSelectElement).value as WeatherChoice }) },
          ...[...WEATHERS, { id: 'surprise', name: 'Surprise me' }].map((w) => h('option', { value: w.id, selected: settings.weather === w.id }, w.name))));

const seasonField = (): HTMLElement =>
  h('label', {}, 'Time of year', h('select', { onChange: (e: Event) => void save({ timeOfYear: (e.target as HTMLSelectElement).value as SeasonChoice }) },
    ...[{ id: 'date', name: 'Same as outside' }, ...SEASONS].map((s) => h('option', { value: s.id, selected: settings.timeOfYear === s.id }, s.name))));

/** Options that rarely change, folded away. `on` names those that are in use, so none works unseen. */
function moreOptions(on: (string | false)[], ...fields: (HTMLElement | null)[]): HTMLElement {
  const used = on.filter(Boolean).join(', ');
  const el = h('details', { class: 'more', open: moreOpen, onToggle: () => { moreOpen = el.open; } },
    h('summary', {}, h('strong', {}, 'More options'), used ? h('span', {}, `In use: ${used}`) : null),
    h('div', { class: 'options' }, ...fields));
  return el;
}
const paceInUse = () => settings.paceWkg > 0 && `pace partners at ${settings.paceWkg.toFixed(1)} W/kg`;
const seasonInUse = () => settings.timeOfYear !== 'date' && SEASONS.find((x) => x.id === settings.timeOfYear)!.name.toLowerCase();

const goRow = (): HTMLElement => h('div', { class: 'go' },
        h('button', { class: 'primary large', disabled: !trainerReady(), onClick: () => void startRide(false) }, 'Ride'),
        h('button', { onClick: () => void startRide(true) }, 'Try without a trainer'),
        trainerHint());

const roadsText = (r: Roads) => `${fmt.distU(r.total)} of roads, ${r.file.network!.junctions.length} junctions`;

/** The way the rider chose to set off. */
function setOff(r: Roads): { edge: number; dir: 1 | -1 } {
  const arms = r.arms(r.file.network!.starts[choice.place].junction);
  return arms[choice.way] ?? arms[0];
}

/** Choosing where to start on roads that connect. The rest is decided on the way. */
function roadsTab(c: Roads): HTMLElement {
  const { starts } = c.file.network!;
  const map = h('canvas', { class: 'course-map', title: 'Click a gold dot to start there' });
  let project: ReturnType<typeof drawNetwork> | null = null;
  const place = (j: number) => { const p = c.junction(j); return project!(p.x, p.y); };
  whenShown(() => {
    project = drawNetwork(map, c, '#e9efe4');
    const g = map.getContext('2d')!;
    starts.forEach((s, i) => dot(g, place(s.junction), i === choice.place ? 8 : 5, i === choice.place ? '#ffffff' : '#ffc22e'));
    g.font = '600 13px "Segoe UI", sans-serif';
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#1f4a3d'; // the map's own green, so names stand clear of the roads
    g.lineWidth = 5;
    g.lineJoin = 'round';
    for (const s of starts) {
      const p = place(s.junction);
      g.strokeText(s.name, p.x + 11, p.y + 4);
      g.fillText(s.name, p.x + 11, p.y + 4);
    }
  });
  const startAt = (i: number) => { choice.place = i; choice.way = 0; render(); };
  map.addEventListener('click', (e) => {
    const far = starts.map((s) => { const p = place(s.junction); return Math.hypot(p.x - e.offsetX, p.y - e.offsetY); });
    const i = far.indexOf(Math.min(...far));
    if (far[i] < 40) startAt(i);
  });
  const arms = c.arms(starts[choice.place].junction);
  const compass = (angle: number) => ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'][(Math.round(angle / (Math.PI / 4)) + 8) % 8];
  const segments = findSegments(c).sort((a, b) => a.kind.localeCompare(b.kind) || b.gain - a.gain);
  return h('div', { class: 'ride-layout' },
    courseList(c),
    h('section', { class: 'course-view' },
      settings.profileSet ? null : profileCard(),
      quickStart(),
      h('div', { class: 'course-head' }, h('div', {}, h('h2', {}, c.file.name),
        h('p', {}, `${roadsText(c)}. Choose left, right or straight on at every junction, and ride for as long as you like.`))),
      h('div', { class: 'course-figure' }, map, segmentList(segments, leaderboards(rides, c.file.id), () => '')),
      h('div', { class: 'options' },
        h('label', {}, 'Start in', h('select', { onChange: (e: Event) => startAt(Number((e.target as HTMLSelectElement).value)) },
          ...starts.map((s, i) => h('option', { value: i, selected: i === choice.place }, s.name)))),
        h('label', {}, 'Set off along', h('select', { onChange: (e: Event) => { choice.way = Number((e.target as HTMLSelectElement).value); } },
          ...arms.map((a, i) => h('option', { value: i, selected: i === choice.way }, `${c.nameOf(a.edge, a.dir)}, ${compass(c.leaving(a.edge, a.dir))}`)))),
        weatherField()),
      moreOptions([paceInUse(), seasonInUse()], ...companyFields(false), seasonField()),
      goRow(),
      c.file.attribution ? h('p', { class: 'small' }, c.file.attribution) : null));
}

function rideTab(): HTMLElement {
  const c = course();
  if (c instanceof Roads) return roadsTab(c);
  const segments = findSegments(c);
  const boards = leaderboards(rides, c.file.id);
  const end = c.lapLength * choice.laps;
  const part = chosen(c);
  const map = h('canvas', { class: 'course-map' });
  const profile = h('canvas', { class: 'course-profile', title: 'Click to choose where to start, or drag across the part you want to ride' });
  /** Shows the stretch on the map and the profile, which draws one lap. */
  const paint = ({ start, finish }: Section) => {
    const project = drawMap(map, c, '#e9efe4', 3);
    const at = drawProfile(profile, c, 0, c.lapLength, { segments });
    const g = profile.getContext('2d')!;
    const lap = Math.floor(start / c.lapLength) * c.lapLength;
    if (isPart(c, { start, finish })) {
      drawStretch(map, c, project, start, finish, '#ffc22e', 4);
      if (finish <= lap + c.lapLength) {
        const [from, to, right] = [at(start - lap).x, at(finish - lap).x, at(c.lapLength).x];
        g.fillStyle = 'rgba(16,32,29,.72)';
        g.fillRect(0, 0, from, profile.height);
        g.fillRect(to, 0, right - to, profile.height);
      }
    }
    const mark = (d: number, color: string) => {
      const p = c.centre(d);
      dot(map.getContext('2d')!, project(p.x, p.y), 6, color);
      dot(g, at(c.lapDistance(d)), 6, color);
    };
    if (finish < end - 0.5) mark(finish, '#ffffff');
    mark(start, '#ffc22e');
  };
  whenShown(() => paint(part));

  const startText = h('output', {});
  const finishText = h('output', {});
  const top = Math.ceil(end / 100) * 100; // so the slider reaches the very end
  const slider = (label: string, min: number, max: number, value: number, move: (d: number) => Section) => {
    const el: HTMLInputElement = h('input', {
      type: 'range', min, max, step: 100, value, 'aria-label': label,
      onInput: () => { show(move(Math.min(end, Number(el.value)))); }, onChange: () => render(),
    });
    return el;
  };
  const start = slider('Start point', 0, top - SHORTEST, part.start, (d) => sectionBetween(d, Math.max(chosen(c).finish, d + SHORTEST), end));
  const finish = slider('Finish point', SHORTEST, top, part.finish, (d) => sectionBetween(Math.min(chosen(c).start, d - SHORTEST), d, end));
  const label = (s: Section) => {
    startText.textContent = s.start ? fmt.distU(s.start) : 'Start line';
    finishText.textContent = s.finish < end - 0.5 ? fmt.distU(s.finish) : 'Finish line';
  };
  const show = (s: Section) => {
    choose(c, s);
    start.value = String(s.start);
    finish.value = String(s.finish);
    label(s);
    paint(s);
  };
  label(part);
  // A click sets where to start. Dragging picks the stretch between two places.
  profile.addEventListener('pointerdown', (down) => {
    if (down.button) return;
    profile.setPointerCapture(down.pointerId);
    const place = (e: PointerEvent) => Math.round(Math.min(1, Math.max(0, e.offsetX / profile.clientWidth)) * c.lapLength / 100) * 100;
    let dragged = false;
    const move = (e: PointerEvent) => {
      if (!dragged && Math.abs(e.offsetX - down.offsetX) < 6) return;
      dragged = true;
      show(sectionBetween(place(down), place(e), Math.min(end, c.lapLength)));
    };
    const stop = (e: Event) => {
      profile.removeEventListener('pointermove', move);
      for (const over of ['pointerup', 'pointercancel']) profile.removeEventListener(over, stop);
      if (e.type === 'pointerup' && !dragged) {
        const d = place(down);
        show(sectionBetween(d, choice.finish !== null && choice.finish >= d + SHORTEST ? choice.finish : end, end));
      }
      setTimeout(render); // the page counts as in use until the button is let go
    };
    profile.addEventListener('pointermove', move);
    for (const over of ['pointerup', 'pointercancel']) profile.addEventListener(over, stop);
  });
  const parts = sectionChoices(c, segments, settings.units === 'imperial');
  const same = (s: Section) => Math.abs(s.start - part.start) < 1 && Math.abs(s.finish - part.finish) < 1;
  const partly = isPart(c, part);
  const picked = partly ? parts.find(same)?.id ?? 'own' : '';
  const pick = (id: string) => {
    const p = parts.find((x) => x.id === id);
    if (p) choice.laps = 1;
    choose(c, p ?? { start: 0, finish: c.lapLength * choice.laps });
    render();
  };

  const past = rides.filter((r) => r.courseId === c.file.id && !r.demo && !r.turned
    && r.startDistance <= choice.start + 20 && r.startDistance + r.distance > choice.start + 500);
  if (!past.some((r) => r.id === choice.ghostId)) choice.ghostId = '';

  return h('div', { class: 'ride-layout' },
    courseList(c),
    h('section', { class: 'course-view' },
      settings.profileSet ? null : profileCard(),
      quickStart(),
      h('div', { class: 'course-head' },
        h('div', {}, h('h2', {}, c.file.name),
          h('p', {}, `${partly ? `Part of the course, ${partText(part)}: ` : ''}${fmt.distU(part.finish - part.start)}, ${fmt.height(partly ? c.climbing(part.start, part.finish) : c.gainPerLap * choice.laps)} of climbing. About ${fmt.about(partly ? estimate(c, part) : estimateLap(c) * choice.laps)} at ${Math.round(settings.ftp * 0.7)} W.`),
          partly ? bestPart(c, part) : bestRoute(c, choice.laps)),
        !c.file.kind ? h('button', {
          class: 'danger', onClick: () => confirmDelete(`Remove "${c.file.name}"? Rides on it stay, but can no longer be raced or exported.`, 'Remove route', async () => {
            await window.api.deleteCourse(c.file.id);
            await loadCourses();
            selectCourse(firstCourse());
            render();
          }),
        }, 'Remove') : null),
      h('div', { class: 'course-figure' }, map,
        segmentList(segments, boards, (x) => `${fmt.dist(x.start)} ${fmt.distUnit()}: `)),
      profile,
      h('div', { class: 'options' },
        c.maxLaps > 1 ? h('label', {}, 'Laps',
          h('select', { onChange: (e: Event) => { choice.laps = Number((e.target as HTMLSelectElement).value); choose(c, sectionBetween(choice.start, choice.finish ?? Infinity, c.lapLength * choice.laps)); render(); } },
            ...Array.from({ length: c.maxLaps }, (_, i) => h('option', { value: i + 1, selected: i + 1 === choice.laps }, String(i + 1))))) : null,
        h('label', {}, 'Which part',
          h('select', { onChange: (e: Event) => pick((e.target as HTMLSelectElement).value) },
            h('option', { value: '' }, 'The whole course'),
            picked === 'own' ? h('option', { value: 'own', selected: true }, 'The part you chose') : null,
            ...parts.map((p) => h('option', { value: p.id, selected: p.id === picked }, p.climb ? `${p.climb}, ${fmt.distU(p.at!)}` : `The last ${p.last} ${fmt.distUnit()}`)))),
        h('label', {}, 'Race a past ride',
          h('select', { disabled: !past.length, onChange: (e: Event) => { choice.ghostId = (e.target as HTMLSelectElement).value; } },
            h('option', { value: '' }, past.length ? 'No' : 'None from this start point yet'),
            ...past.map((r) => h('option', { value: r.id, selected: r.id === choice.ghostId },
              `${fmt.date(r.startedAt)}, ${partOf(r, c) ? `${partText(partOf(r, c)!)}, ` : ''}${r.finish ? `finished in ${fmt.time(r.finish.seconds)}` : `${fmt.distU(r.distance)} in ${fmt.time(r.seconds)}`}`)))),
        h('label', {}, 'Race simulated riders',
          h('select', { onChange: (e: Event) => { choice.race = (e.target as HTMLSelectElement).value as RaceLevel | ''; render(); } },
            h('option', { value: '' }, 'No'),
            ...RACE_LEVELS.map((l) => h('option', { value: l.id, selected: l.id === choice.race }, l.name)))),
        weatherField()),
      moreOptions([!choice.race && paceInUse(), !!choice.pacing && 'pacing plan', seasonInUse()],
        h('label', {}, h('span', {}, 'Start at ', startText), start),
        h('label', {}, h('span', {}, 'Finish at ', finishText), finish),
        ...companyFields(!!choice.race),
        pacingField(choice, () => usualEffort(c), render), seasonField()),
      choice.pacing ? pacingCard(pacingPlan(c, choice.pacing, chosen(c), settings.raceDay), choice, settings, (patch) => { void save(patch); render(); }, render) : null,
      goRow(),
      c.file.attribution ? h('p', { class: 'small' }, c.file.attribution) : null));
}

/** An effort most riders can hold for about as long as the route takes. A long race course leaves something for the run. */
function usualEffort(c: Course): number {
  const seconds = estimate(c, chosen(c));
  return Math.round(100 * raceEffort(seconds) * (c.file.kind === 'race' ? 0.9 : 0.95));
}

let lastPlan: { key: string; plan: PacingPlan } | null = null;
function pacingPlan(c: Course, effort: number, { start, finish }: Section, conditions: Conditions): PacingPlan {
  const { riderKg, bikeKg, cda, crr, ftp } = settings;
  const key = [c.file.id, effort, start, finish, riderKg, bikeKg, cda, crr, ftp, JSON.stringify(conditions)].join();
  if (lastPlan?.key !== key) lastPlan = { key, plan: new PacingPlan({ course: c, start, finish, body: { riderKg, bikeKg, cda, crr }, ftp, effort, conditions }) };
  return lastPlan.plan;
}

/** A ride can start before the trainer is awake: the ride screen waits for it. */
const trainerReady = () => !!devices.saved('trainer');

/** What to do about the trainer, or nothing when it is heard. */
function trainerHint(): HTMLElement | null {
  if (devices.link.trainer === 'live') return null;
  const trainer = devices.saved('trainer');
  if (!trainer) return h('button', { onClick: toTrainer }, 'Set up your trainer…');
  if (trainer.via === 'ant' && devices.antState.state === 'error') return h('p', { class: 'status lost' }, devices.antState.message ?? '');
  return h('p', {}, 'Your trainer is asleep. Start now, and turn the pedals when you are ready.');
}

/** Opens the devices, and starts looking when there is no trainer yet. */
function toTrainer(): void {
  go('devices');
  if (!devices.saved('trainer') && devices.antState.state !== 'scanning') void devices.scanAnt();
}

/** The best time for the chosen number of laps, which opens all of them. */
function bestRoute(c: Course, laps: number): HTMLElement | null {
  const board = routeTimes(rides, { id: c.file.id, lapLength: c.lapLength }).get(laps);
  return board ? h('button', { class: 'route-best', onClick: () => showRoute(c, laps, board) },
    'Your best for the whole route: ', h('b', {}, fmt.time(board[0].seconds)), board.length > 1 ? ` of ${board.length} rides` : '') : null;
}

function bestPart(c: Course, part: Section): HTMLElement | null {
  const board = sectionTimes(rides, { id: c.file.id, lapLength: c.lapLength, isLoop: c.isLoop }, part);
  return board.length ? h('button', { class: 'route-best', onClick: () => showPart(c, part, board) },
    'Your best for this part: ', h('b', {}, fmt.time(board[0].seconds)), board.length > 1 ? ` of ${board.length} rides` : '') : null;
}

/** The part of the course a ride was set to cover, or nothing when it was all of it. */
function partOf(r: Pick<Ride, 'startDistance' | 'finishDistance' | 'laps'>, c: Course | undefined): Section | null {
  const finish = r.finishDistance ?? (c && c.lapLength * Math.min(r.laps ?? 1, c.maxLaps));
  return finish && (r.finishDistance || r.startDistance > 0) ? { start: r.startDistance, finish } : null;
}

/** Shown until the rider has looked at the numbers that speed, calories and workouts depend on. */
function profileCard(): HTMLElement {
  return h('div', { class: 'panel profile' },
    h('h3', {}, 'Before you ride: are these right?'),
    h('p', { class: 'small' }, 'Your speed, calories and workouts are worked out from them. You can change them later under Settings. If you do not know your FTP, take a test under Workouts.'),
    h('div', { class: 'options' }, ...bodyFields()),
    h('button', { class: 'primary', onClick: () => void save({ profileSet: true }).then(render) }, 'These are right'));
}

/** The ways to be riding with one press. */
function quickStart(): HTMLElement | null {
  const cards = [todayCard(), againCard()].filter((x) => x !== null);
  return cards.length ? h('div', { class: 'today' }, ...cards) : null;
}

/** The last ride once more, unless the page already shows it. */
function againCard(): HTMLElement | null {
  const last = lastSetup(rides, courses);
  if (!last) return null;
  const { course: c, ...setup } = last;
  const same = c === course() && (Object.keys(setup) as (keyof typeof setup)[]).every((k) => setup[k] === choice[k]);
  if (same) return null;
  const demo = !trainerReady();
  return h('div', { class: 'panel plan-next' },
    h('span', {}, 'Last time: ', h('b', {}, c.file.name), `, ${setupText(last)}.`),
    h('button', { onClick: () => { selectCourse(c); Object.assign(choice, setup); void startRide(demo); } }, demo ? 'Ride it again without a trainer' : 'Ride it again'));
}

function setupText({ course: c, laps, start, finish, race, pacing, rehearse, place }: RideSetup): string {
  if (c instanceof Roads) return `from ${c.file.network!.starts[place].name}`;
  const end = c.lapLength * laps;
  return [
    start || finish ? partText({ start, finish: finish ?? end }) : c.maxLaps > 1 ? lapsText(laps) : fmt.distU(end),
    race && 'a race',
    pacing && (rehearse ? 'as a race rehearsal' : `with target watts at ${pacing}%`),
  ].filter(Boolean).join(', ');
}

/** What to ride today: the plan's next ride, or one that suits the last weeks. */
function todayCard(): HTMLElement | null {
  const next = workouts.nextInPlan();
  const race = workouts.aroundRace();
  if (!next && !race && !rides.some((r) => !r.demo)) return null;
  const s = race ?? suggestRide(rides, settings.ftp, next && { workoutId: next.workout.id, plan: `${next.plan}, week ${next.week}`, day: next.day });
  const workout = LIBRARY.find((w) => w.id === s.workoutId);
  const change = workouts.adjustment();
  const on = workout && trainerReady() ? workouts.courseFor(workout) : null;
  const today = h('div', { class: 'panel plan-next' },
    h('span', {}, 'Today: ', h('b', {}, workout?.name ?? 'Rest'), `. ${s.reason}`),
    h('div', { class: 'row' },
      s.putOff ? h('button', { onClick: () => void workouts.putOffNext() }, `Move ${next!.workout.name} to tomorrow`) : null,
      next?.day ? h('button', { onClick: () => { workouts.showPlan(); go('workouts'); } }, 'Your week') : null,
      workout ? h('button', { onClick: () => { workouts.open(workout.id); go('workouts'); } }, 'Open workout') : null,
      workout && on ? h('button', { title: `On ${on.file.name}`, onClick: () => { if (on !== course()) selectCourse(on); void startRide(false, workout); } }, 'Start workout') : null));
  return change ? h('div', { class: 'today' }, today, change) : today;
}

/** Offer to carry on a ride that a crash or power cut ended. It is already saved as it stands. */
function offerToContinue({ ride, run }: RecoveredRide): void {
  const c = courses.find((x) => x.file.id === ride.courseId);
  // A test cannot be picked up partway.
  const possible = !!c && (!ride.workout || !!run);
  let carryingOn = false;
  const d = h('dialog', {},
    h('h3', {}, 'Your last ride was cut off'),
    h('p', {}, `${ride.workout ? `${ride.workout.name}, ` : ''}${ride.courseName}, ${fmt.distU(ride.distance)} in ${fmt.time(ride.seconds)}, has been saved.${possible ? ' You can carry on from where it stopped.' : ''}`),
    h('div', { class: 'row' },
      possible ? h('button', { class: 'primary', onClick: () => {
        carryingOn = true;
        d.close();
        selectCourse(c);
        void startRide(ride.demo, run?.workout, { ride, run });
      } }, 'Carry on riding') : null,
      h('button', { onClick: () => d.close() }, possible ? 'Leave it there' : 'OK')));
  d.addEventListener('close', () => {
    d.remove();
    void window.api.recoveredSeen(carryingOn);
    if (!carryingOn) void planDone(ride);
  });
  document.body.append(d);
  d.showModal();
}

let drawing: RouteMap | null = null;

/** Opens the map near the route on screen. */
function drawRoute(): void {
  const [lon, lat] = course().file.points[0];
  const leave = () => { drawing?.close(); drawing = null; render(); };
  drawing = new RouteMap({
    at: [lon, lat], onClose: leave,
    onSaved: async (made) => {
      await loadCourses();
      const c = courses.find((x) => x.file.id === made.id);
      if (c) showNewRoute(c);
      leave();
      root.querySelector('.course-list .on')?.scrollIntoView({ block: 'nearest' });
    },
  });
  render();
}

async function importGpx(): Promise<void> {
  const r = await window.api.importGpx();
  if (r.error) notice(r.error);
  if (!r.course) return;
  await loadCourses();
  const c = courses.find((x) => x.file.id === r.course!.id);
  if (c) showNewRoute(c);
  render();
  root.querySelector('.course-list .on')?.scrollIntoView({ block: 'nearest' });
}

/** A race on the chosen course, with riders who remember the earlier ones. `stage` is its number in the season. */
function raceSetup(stage?: number): RaceSetup | null {
  const seed = Math.floor(Math.random() * 2 ** 31);
  const { season } = settings;
  if (stage !== undefined && season) {
    const entries = seasonEntries(season, rides);
    return { level: season.level, riders: entries.length, seed, entries, season: { id: season.id, stage } };
  }
  if (!choice.race) return null;
  const riders = settings.bots || DEFAULT_SETTINGS.bots;
  return { level: choice.race, riders, seed, entries: startList(riders, rides, seed) };
}

async function startRide(demo: boolean, workout?: Workout, resume?: RecoveredRide, stage?: number): Promise<void> {
  if (loading) return;
  const c = course();
  if (settings.courseId !== c.file.id) void save({ courseId: c.file.id });
  loading = true;
  root.replaceChildren(h('main', { class: 'loading', role: 'status' }, h('p', {}, `Loading ${c.file.name}…`)));
  try {
    const assets = await loadWorld(c);
    // Building the first stretch of the course blocks drawing, so let the message appear first.
    await new Promise((done) => { setTimeout(done, 50); });
    await openRide(c, assets, demo, workout, resume, stage);
  } catch (e) {
    riding = null;
    document.querySelector('section.ride')?.remove();
    notice(`The ride could not start: ${(e as Error).message}`);
  }
  loading = false;
  render();
}

async function openRide(c: Course, assets: WorldAssets, demo: boolean, workout?: Workout, cutOff?: RecoveredRide, stage?: number): Promise<void> {
  const resume = cutOff?.ride;
  let ghost: Ghost | null = null;
  // A workout is set by time, so it always gets the whole course.
  const start = workout ? 0 : resume?.startDistance ?? choice.start;
  const laps = workout ? c.maxLaps : resume?.laps ?? choice.laps;
  const finishDistance = workout ? undefined : resume ? resume.finishDistance : choice.finish ?? undefined;
  const away = resume ? (Date.now() - Date.parse(resume.startedAt)) / 1000 - resume.samples.wall.at(-1)! : 0;
  // On connected roads there is no fixed course to race on or to plan for.
  const roads = c instanceof Roads ? c : null;
  const path = roads ? resume?.route ? new Trail(roads, resume.route) : Trail.from(roads, setOff(roads)) : c;
  if (choice.ghostId && !workout && !resume) {
    const past = await window.api.ride(choice.ghostId);
    if (past && Ghost.covers(past, choice.start)) ghost = new Ghost(past, choice.start);
  }
  const effort = workout ? 0 : resume ? resume.pacing?.effort ?? 0 : choice.pacing;
  const plan = effort ? pacingPlan(c, effort, { start, finish: finishOf(c, laps, finishDistance) }, resume ? cleanConditions(resume.pacing?.raceDay) : settings.raceDay) : null;
  const fuel = !plan ? null : resume ? resume.pacing?.fuel ?? null : choice.rehearse ? settings.fuel : null;
  const body = { riderKg: settings.riderKg, bikeKg: settings.bikeKg, cda: settings.cda, crr: settings.crr };
  // A ride that was cut off goes on as the same rider, or its race would be a different one.
  const scene = resume?.scene ?? { weather: pickWeather(settings.weather), season: pickSeason(settings.timeOfYear, c.file.points[0][1]), body, drafting: settings.drafting };
  const session = new RideSession({
    course: path, laps, resume: resume ? { ride: resume, away } : null, workout: cutOff?.run ? WorkoutRun.restore(cutOff.run) : workout ? new WorkoutRun(workout, settings.ftp) : null, botCount: settings.bots, ftp: resume?.ftp ?? settings.ftp, ghost,
    body: scene.body, drafting: scene.drafting,
    // A workout sets your power, so a group holding its own would only be lost.
    paceWkg: workout ? 0 : settings.paceWkg,
    race: resume ? resume.race : workout || roads ? null : raceSetup(stage),
    header: {
      id: resume?.id ?? `ride-${Date.now()}`, courseId: c.file.id, courseName: c.file.name,
      startedAt: resume?.startedAt ?? new Date().toISOString(), startDistance: start, ...(finishDistance && { finishDistance }), demo, laps, ftp: resume?.ftp ?? settings.ftp, scene,
      ...(plan && { pacing: plan.record(fuel) }),
    },
  });
  const screen = new RideScreen({
    session, plan, fuel, course: path, scenery: c, assets, settings: { ...settings, weather: scene.weather, timeOfYear: scene.season }, devices, demo,
    times: new Map([...leaderboards(rides, c.file.id)].map(([id, board]) => [id, board.map((e) => e.seconds)])),
    onSettings: save,
    onDone: (ride) => void finishRide(ride),
  });
  await screen.start();
  riding = screen;
  (window as unknown as { __ride: unknown }).__ride = riding;
  root.replaceChildren();
}

async function finishRide(ride: Ride): Promise<void> {
  let saved = false;
  let note = 'Saved.';
  let failed = false;
  try {
    const result = await window.api.endRide(ride);
    saved = !!result;
    if (!result) note = 'This ride was under 30 seconds, so it was not saved.';
    else if (result.fitError) note = `The ride is saved, but not its FIT file: ${result.fitError}`;
  } catch (e) {
    failed = true;
    note = `The ride could not be saved: ${(e as Error).message} Free some disk space and try again. Closing the app is safe too: it keeps a backup and tries again at the next start.`;
  }
  // The ride is safe by now, so a plan that cannot be saved must not hold up its summary.
  if (saved) await planDone(ride);
  // The summary can do with the list as it was.
  rides = await window.api.rides().catch(() => rides);
  riding = null;
  showSummary(ride, saved, note, ride.race?.season ? 'races' : 'ride', failed ? () => void finishRide(ride) : undefined);
}

/** Tick a finished workout off in the training plan. */
async function planDone(ride: Ride): Promise<void> {
  if (!ride.demo && ride.workout?.mainDone && ride.workout.id) await Promise.resolve(workouts.finished(ride.workout.id, dayOf(new Date(ride.startedAt)))).catch(() => {});
}

async function watchReplay(ride: Ride, scenery: Course): Promise<void> {
  if (loading) return;
  loading = true;
  try { (window as unknown as { __replay: unknown }).__replay = await openReplay(ride, scenery, settings); } catch (e) {
    document.querySelector('section.replay')?.remove();
    notice(`The replay could not start: ${(e as Error).message}`);
  }
  loading = false;
}

async function openPastRide(id: string, back: Tab = 'history'): Promise<void> {
  const ride = await window.api.ride(id);
  if (ride) showSummary(ride, true, '', back);
  else notice('This ride could not be found.');
}

function showSummary(ride: Ride, saved: boolean, note: string, back: Tab, retry?: () => void): void {
  summaryOpen = true;
  root.replaceChildren(h('main', { class: 'summary' }, summary(ride, saved, note, () => {
    summaryOpen = false;
    tab = back;
    render();
  }, retry)));
}

function summary(ride: Ride, saved: boolean, note: string, close: () => void, retry?: () => void): HTMLElement {
  const found = courses.find((x) => x.file.id === ride.courseId); // an imported course may since have been deleted
  const c = found && asRidden(found, ride);
  const segments = c ? findSegments(c) : [];
  const before = leaderboards(rides.filter((r) => r.startedAt < ride.startedAt), ride.courseId);
  const boards = leaderboards(rides, ride.courseId);
  const { samples: s } = ride;
  const totals = rideTotals(s);
  const kj = Math.round(totals.kilojoules);
  const stat = (v: string, name: string) => h('div', { class: 'cell' }, h('b', {}, v), h('span', {}, name));

  const charts: [HTMLCanvasElement, (canvas: HTMLCanvasElement) => void][] = [];
  const chart = (title: string, detail: string, draw: (canvas: HTMLCanvasElement) => void) => {
    const canvas = h('canvas', { role: 'img', 'aria-label': `${title}, ${detail}` });
    charts.push([canvas, draw]);
    return h('figure', {}, h('figcaption', {}, h('strong', {}, title), h('span', {}, detail)), canvas);
  };
  // Along the road as it was ridden, so the way back after turning around follows the way out.
  const along = ridden(s.d);
  const to = s.d[s.d.length - 1];
  const figures = along.at(-1)! < 50 ? null : h('div', { class: 'traces' },
    c && chart('Elevation', `${fmt.height(ride.ascent)} climbed`, (v) => void drawProfile(v, { lapLength: Infinity, elevation: (d) => c.elevation(interpolate(along, s.d, d)) }, 0, along.at(-1)!)),
    chart('Power', `average ${ride.avgPower} W, highest ${totals.maxPower} W`, (v) => drawTrace(v, along, s.power, '#ffc22e')),
    ride.avgHr ? chart('Heart rate', `average ${ride.avgHr} bpm, highest ${totals.maxHr} bpm`, (v) => drawTrace(v, along, s.hr, '#ff8f77')) : null,
    chart('Speed', `highest ${fmt.speed(totals.maxSpeed)} ${fmt.speedUnit()}`, (v) => drawTrace(v, along, s.speed, '#8fe9ff')),
    h('p', { class: 'small' }, `Left to right: the ${fmt.distU(ride.distance)} you rode.`));

  const el = h('section', { class: 'panel' },
    h('div', {},
      h('h2', {}, ride.finished ? `${ride.courseName} finished${ride.finish ? ` in ${fmt.time(ride.finish.seconds)}` : ''}` : ride.courseName),
      partOf(ride, c) && !ride.workout ? h('p', {}, `Part of the course, ${partText(partOf(ride, c)!)}`) : null,
      h('p', { class: 'small' }, new Date(ride.startedAt).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' }))),
    h('div', { class: 'stats' },
      stat(fmt.dist(ride.distance), fmt.distUnit()), stat(fmt.time(ride.seconds), 'ride time'),
      stat(fmt.speed(ride.distance / Math.max(1, ride.seconds)), `avg ${fmt.speedUnit()}`), stat(fmt.height(ride.ascent), 'climbed'),
      stat(kj.toLocaleString(), 'kJ'), stat(`≈ ${Math.round(caloriesFor(totals.kilojoules)).toLocaleString()}`, 'calories'),
      stat(String(ride.avgPower), 'avg watts'), stat(ride.avgHr ? String(ride.avgHr) : '--', 'avg bpm'),
      stat(totals.avgCadence ? String(totals.avgCadence) : '--', 'avg rpm')),
    ride.workout ? workoutResult(ride.workout, ride.demo) : null,
    ride.race ? raceResult(ride.race, ride.demo) : null,
    routeResult(ride, c),
    pacingResult(ride, chart),
    ftpSuggestion(ride),
    saved && !ride.demo ? goalLine(ride) : null,
    ride.workout?.steps?.length ? stepResults(ride.workout.steps, charts) : null,
    driftResult(ride),
    rideCurve(ride, rides),
    figures,
    ride.efforts.length ? h('table', {},
      h('thead', {}, h('tr', {}, ...['Segment', 'Lap', 'Time', 'Against your best', 'Leaderboard'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...ride.efforts.map((e) => {
        const b = before.get(e.segmentId)?.[0].seconds;
        const segment = segments.find((x) => x.id === e.segmentId);
        const board = boards.get(e.segmentId) ?? [];
        const place = placeOf(e.seconds, board.map((x) => x.seconds));
        return h('tr', {},
          h('td', {}, segment?.name ?? 'Segment'), h('td', {}, String(e.lap + 1)),
          h('td', {}, fmt.time(e.seconds)),
          h('td', { class: !ride.demo && (b === undefined || e.seconds < b) ? 'gold' : '' }, b === undefined ? ride.demo ? '--' : 'First time' : fmt.gap(e.seconds - b)),
          h('td', {}, segment && board.length && !ride.demo
            ? h('button', { onClick: () => showBoard(segment, board, ride.id) }, `${fmt.place(place)} of ${board.length}`) : '--'));
      }))) : null,
    ride.demo ? h('p', {}, 'This was a try-out without a trainer, so it does not count towards your best times.') : null,
    note ? h('p', {}, note) : null,
    ride.picture ? h('p', { class: 'small' }, pictureText(ride.picture)) : null,
    saved ? garminRide(ride) : null,
    h('div', { class: 'row' },
      retry ? h('button', { class: 'primary', onClick: retry }, 'Try saving again') : null,
      h('button', { class: retry ? '' : 'primary', onClick: close }, 'Done'),
      c && !c.endless && saved && !ride.finished && !ride.workout && to > 100 && to < finishOf(c, ride.laps ?? c.maxLaps, ride.finishDistance) - SHORTEST ? h('button', { onClick: () => {
        selectCourse(c);
        choice.laps = Math.min(c.maxLaps, ride.laps ?? choice.laps);
        choose(c, sectionBetween(Math.floor(to / 100) * 100, ride.finishDistance ?? Infinity, c.lapLength * choice.laps));
        close();
        go('ride');
      } }, `Start a ride from ${fmt.distU(to)}`) : null,
      found && canReplay(ride) ? h('button', { onClick: () => void watchReplay(ride, found) }, 'Watch replay') : null,
      saved ? h('button', { onClick: () => showFit(ride.id) }, 'Show FIT file') : null,
      saved ? h('button', { class: 'danger', onClick: () => deleteRide(ride, close) }, 'Delete ride') : null));
  new ResizeObserver(() => { for (const [canvas, draw] of charts) draw(canvas); }).observe(el);
  return el;
}

/** How smoothly the ride was drawn, and what that took. */
const pictureText = ({ fps, low, busy, sharpness }: PictureRecord): string =>
  `Picture: ${Math.round(fps)} frames a second${low < fps * 0.8 ? `, and ${Math.round(low)} at its slowest` : ''}${busy === undefined ? '' : `. The graphics card was busy ${Math.round(busy * 100)}% of the time`}${sharpness > 0.985 ? '' : `, at ${Math.round(sharpness * 100)}% sharpness`}.`;

/** Where you came in the race, and everyone's time. */
function raceResult({ level, riders, results, entries, season }: RaceRecord, demo: boolean): HTMLElement {
  const field = RACE_LEVELS.find((l) => l.id === level)!.name;
  if (!results) return h('div', { class: 'workout-result' }, h('strong', {}, 'Race not finished'), h('p', {}, `${field}, ${riders} riders.`));
  const place = results.findIndex((r) => r.you) + 1;
  const firsts = (demo ? [] : entries ?? []).filter((e) => e.ahead && !e.behind && results.findIndex((r) => r.name === e.name) >= place).map((e) => e.name);
  return h('div', { class: 'workout-result' },
    h('strong', {}, `${season ? `Season race ${season.stage + 1}` : 'Race'}: ${fmt.place(place)} of ${results.length}`), h('p', {}, { easier: 'A field weaker than you.', even: 'A field about as strong as you.', harder: 'A field stronger than you.' }[level]),
    firsts.length ? h('p', {}, `You finished ahead of ${new Intl.ListFormat('en').format(firsts)} for the first time.`) : null,
    h('details', { open: true }, h('summary', {}, 'All results'), h('table', { class: 'race-results' },
      h('thead', {}, h('tr', {}, ...['', 'Rider', 'Time', 'Behind', 'W/kg'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...results.map((r, i) => h('tr', { class: r.you ? 'gold' : '' }, h('td', {}, fmt.place(i + 1)), h('td', {}, r.name, entries && !r.you ? h('span', { class: 'small' }, ` ${rivalOf(r.name)?.style.name ?? ''}`) : ''), h('td', {}, fmt.time(r.seconds)),
        h('td', {}, i ? fmt.gap(r.seconds - results[0].seconds) : ''), h('td', {}, r.wkg.toFixed(1))))))));
}

/** Your place among earlier rides of the whole route, or of the same part of it, when this one reached its finish. */
function routeResult(ride: Ride, c: Course | undefined): HTMLElement | null {
  if (!c || c.endless) return null;
  const part = partOf(ride, c);
  if (part) {
    if (ride.workout || ride.demo || !ride.finish || ride.turned) return null;
    const board = sectionTimes(rides, { id: c.file.id, lapLength: c.lapLength, isLoop: c.isLoop }, part);
    return timeResult('This part of the course', ride.finish.seconds, board, ride, 'Your first time for this part.', () => showPart(c, part, board, ride.id));
  }
  const mine = [...routeTimes([ride], { id: c.file.id, lapLength: c.lapLength })][0];
  if (!mine) return null;
  const [laps] = mine;
  const board = routeTimes(rides, { id: c.file.id, lapLength: c.lapLength }).get(laps) ?? [];
  return timeResult(`Whole route${c.maxLaps > 1 ? `, ${lapsText(laps)}` : ''}`, mine[1][0].seconds, board, ride, 'Your first time for this route.', () => showRoute(c, laps, board, ride.id));
}

function timeResult(what: string, seconds: number, board: BoardEntry[], ride: Ride, first: string, showAll: () => void): HTMLElement {
  const before = board.filter((e) => e.startedAt < ride.startedAt);
  const gap = before.length ? seconds - before[0].seconds : 0;
  return h('div', { class: 'workout-result' },
    h('strong', {}, `${what}: ${fmt.time(seconds)}`),
    h('p', {}, !before.length ? first : gap < 0 ? `A new best, by ${fmt.time(-gap)}.` : `${fmt.time(gap)} off your best at the time.`),
    board.length ? h('button', { onClick: showAll }, 'All your times') : null);
}

const SUGGEST_DAYS = 42;
/** Offers a higher FTP when a recent ride shows one. Nothing changes until the rider says so. */
function ftpSuggestion(ride: Ride): HTMLElement | null {
  const old = Date.now() - Date.parse(ride.startedAt) > SUGGEST_DAYS * 86400_000;
  if (ride.demo || old || ride.workout?.ftpAfter !== undefined) return null; // a test has already set it
  const shown = Math.min(FTP_RANGE.max, ftpShown(rideStats(ride.samples)) ?? 0);
  if (shown < settings.ftp + 3) return null;
  const before = settings.ftp;
  const text = h('p', {}, `The hardest part of this ride points to about ${shown} W. Yours is set to ${before} W. Change it?`);
  const buttons = h('div', { class: 'row' },
    h('button', { class: 'primary', onClick: () => void save({ ftp: shown }).then(() => {
      text.textContent = `Your FTP is now ${shown} W. Workouts follow it.`;
      buttons.remove();
    }, () => { text.textContent = 'The new FTP could not be saved. Set it under Workouts.'; }) }, `Use ${shown} W`),
    h('button', { onClick: () => box.remove() }, `Keep ${before} W`));
  const box = h('div', { class: 'workout-result ftp-suggestion' }, h('strong', {}, 'Your FTP may be higher'), text, buttons);
  return box;
}

function goalLine(ride: Ride): HTMLElement | null {
  const recent = Date.now() - Date.parse(ride.startedAt) < 86400_000;
  const text = recent ? goalText(rides, settings.ftp, settings.weeklyGoal) : null;
  return text ? h('p', {}, `Weekly goal: ${text}`) : null;
}

/** What each step of a workout asked for, against what was ridden. */
function stepResults(steps: StepResult[], charts: [HTMLCanvasElement, (canvas: HTMLCanvasElement) => void][]): HTMLElement {
  const asked = steps.filter((s) => s.asked !== null);
  const held = asked.filter((s) => onTarget(s.average, s.asked!) === 'good').length;
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Power ridden in each step against its target' });
  charts.push([canvas, (v) => drawSteps(v, steps)]);
  return h('div', { class: 'traces step-results' },
    h('figure', {}, h('figcaption', {}, h('strong', {}, 'Planned and ridden power'),
      h('span', {}, asked.length ? `${held} of ${asked.length} steps within 5% of the target` : '')), canvas),
    h('p', { class: 'small' }, 'Each bar is the power you rode and the white line is the target. Green is within 5%, orange below and blue above.'),
    h('details', { open: steps.length <= 8 }, h('summary', {}, 'Every step'),
      h('table', {}, h('thead', {}, h('tr', {}, ...['Step', 'Time', 'Planned', 'Ridden', 'Difference'].map((t) => h('th', {}, t)))),
        h('tbody', {}, ...steps.map((s) => h('tr', {},
          h('td', {}, s.label), h('td', {}, fmt.time(s.seconds)), h('td', {}, s.asked === null ? 'Your own effort' : `${s.asked} W`), h('td', {}, `${s.average} W`),
          h('td', { class: s.asked === null ? '' : onTarget(s.average, s.asked) }, s.asked === null ? '' : `${s.average > s.asked ? '+' : s.average < s.asked ? '−' : ''}${Math.abs(s.average - s.asked)} W`)))))));
}

function workoutResult(w: NonNullable<Ride['workout']>, demo: boolean): HTMLElement {
  const { ftpBefore: before, ftpAfter: after } = w;
  const text = h('p', {});
  const box = h('div', { class: 'workout-result' }, h('strong', {}, `${w.name}${w.completed || after !== undefined ? '' : w.mainDone ? ', shortened' : ', not finished'}`), text);
  if (!w.test) text.textContent = `Ridden with your FTP at ${before} W.`;
  else if (after === undefined) text.textContent = 'The test was not finished, so your FTP stays as it was.';
  else if (demo) text.textContent = `This try-out came to ${after} W. Your FTP has not been changed.`;
  else {
    text.textContent = `FTP result: ${after} W (${before} W before the test).`;
    // Offered only while the test's result is still the FTP in use.
    if (settings.ftp === after && after !== before) {
      text.textContent += ' Your workouts now use it.';
      const undo = h('button', { onClick: () => void save({ ftp: before }).then(() => {
        text.textContent = `The test came to ${after} W. Your FTP is back at ${before} W.`;
        undo.remove();
      }) }, `Go back to ${before} W`);
      box.append(undo);
    }
  }
  return box;
}

function deleteRide(ride: Pick<Ride, 'id' | 'startedAt'>, then: () => void): void {
  confirmDelete(`Delete your ride from ${fmt.date(ride.startedAt)}? Its segment times go too. The FIT file stays in your Documents folder.`, 'Delete ride', async () => {
    await window.api.deleteRide(ride.id);
    rides = await window.api.rides();
    then();
  });
}

function showFit(id: string): void {
  window.api.showFit(id).then((ok) => { if (!ok) notice('This ride could not be found.'); }, (e: Error) => notice(e.message));
}

/* ---------- devices tab ---------- */

let bleNote = '';
let blePicking: SavedDevice['kind'] | null = null;
/** What the search calls the chosen device. Unlike the page's own name for it, this stays the same between starts. */
let picked = '';
let bleFound: { id: string; name: string }[] = [];

function devicesTab(): HTMLElement {
  const block = (kind: SavedDevice['kind'], title: string, extra: HTMLElement | null = null) => {
    const saved = devices.saved(kind);
    const found = devices.found.filter((d) => d.kind === kind && d.id !== saved?.id);
    return h('section', { class: 'panel' },
      h('h2', {}, title),
      h('p', { class: `status ${devices.link[kind]}` }, saved
        ? `${saved.name} over ${saved.via === 'ant' ? 'ANT+' : 'Bluetooth'}. ${linkText(kind)}.` : 'Nothing chosen yet.'),
      saved ? h('div', { class: 'row' },
        saved.via === 'ble' && devices.link[kind] !== 'live' ? h('button', { class: 'primary', onClick: () => void pairBle(kind) }, 'Connect') : null,
        h('button', { onClick: () => { devices.forget(kind); void useDevice(kind, null); } }, 'Forget')) : null,
      h('ul', { class: 'found' }, ...found.map((d) => h('li', {}, h('span', {}, `${d.name} (ANT+)`),
        h('button', { onClick: () => void useDevice(kind, d) }, 'Use this one')))),
      blePicking === kind ? h('div', {},
        h('ul', { class: 'found' }, ...bleFound.map((d) => h('li', {}, h('span', {}, `${d.name || 'Unnamed device'} (Bluetooth)`),
          h('button', { onClick: () => { picked = d.id; window.api.pickBle(d.id); } }, 'Use this one')))),
        h('p', {}, 'Searching over Bluetooth…'),
        h('button', { onClick: () => window.api.pickBle('') }, 'Stop searching'))
        : h('button', { disabled: blePicking !== null, onClick: () => void pairBle(kind) }, 'Search Bluetooth'),
      extra);
  };
  const { state, message } = devices.antState;
  return h('div', { class: 'device-layout' },
    h('section', { class: 'panel wide' },
      h('h2', {}, 'ANT+ stick'),
      h('p', { class: state === 'error' ? 'status lost' : 'status' }, state === 'error' ? message ?? '' : {
        off: 'Search to find your trainer and sensors.',
        scanning: 'Searching. Turn the pedals and wear the heart rate strap so both wake up.',
        connected: 'Following your chosen devices.',
      }[state]),
      h('button', { class: 'primary', disabled: state === 'scanning', onClick: () => void devices.scanAnt() }, 'Search ANT+')),
    block('trainer', 'Smart trainer', devices.link.trainer === 'live' ? calibrationRow() : null), block('heartRate', 'Heart rate monitor'),
    block('power', 'Power meter (optional)', h('p', { class: 'small' }, 'Its watts and cadence are used instead of the trainer’s.')),
    block('cadence', 'Cadence sensor (optional)', h('p', { class: 'small' }, 'Worth adding if your trainer’s cadence is missing or jumps about.')),
    bleNote ? h('p', { class: 'status lost wide' }, bleNote) : null);
}

function calibrationRow(): HTMLElement {
  return h('div', { class: 'calibrate' },
    h('button', { class: devices.uncalibrated ? 'primary' : undefined, onClick: calibrate }, 'Calibrate…'),
    h('p', { class: 'small' }, devices.uncalibrated ? 'Your trainer asks to be calibrated.'
      : 'Do this now and then, after riding for ten minutes, so the power is right.'));
}

/** Guides the rider through a spin-down. */
function calibrate(): void {
  const text = h('p', { role: 'status' });
  const speed = h('b', { class: 'speed' });
  const again = h('button', { hidden: true, onClick: () => begin() }, 'Try again');
  const close = h('button', { onClick: () => d.close() }, 'Cancel');
  const d = h('dialog', { class: 'calibration' }, h('h2', {}, 'Calibrate the trainer'), speed, text, h('div', { class: 'row' }, again, close));
  const show = () => {
    const c = devices.calibration;
    if (!c) return;
    c.tick(performance.now() / 1000);
    speed.textContent = `${fmt.speed(devices.wheelSpeed)} ${fmt.speedUnit()}`;
    const goal = c.target ? ` to ${fmt.speed(c.target)} ${fmt.speedUnit()}` : '';
    text.textContent = {
      waiting: 'Keep pedalling. Waiting for the trainer to answer…', faster: `Speed up${goal}.`,
      coast: 'Stop pedalling now, and let the wheel slow down by itself.',
      done: 'Done. The trainer keeps the result.',
      failed: 'That did not work. Speed up smoothly, then stop pedalling completely as soon as you are told to.',
      noAnswer: 'Your trainer did not answer. Calibrate it in its own app instead, such as Tacx Training. The trainer keeps the result, so it counts here too.',
    }[c.step];
    speed.hidden = c.over;
    again.hidden = !c.over || c.step === 'done';
    close.textContent = c.over ? 'Close' : 'Cancel';
  };
  const begin = () => { devices.calibrate().catch(() => {}).finally(show); };
  const timer = setInterval(show, 200);
  d.addEventListener('close', () => {
    clearInterval(timer);
    d.remove();
    void devices.endCalibration().finally(render);
  });
  document.body.append(d);
  d.showModal();
  begin();
}

async function useDevice(kind: SavedDevice['kind'], d: SavedDevice | null): Promise<void> {
  if (d?.via === 'ant') devices.forget(kind);
  await save({ devices: [...settings.devices.filter((x) => x.kind !== kind), ...(d ? [d] : [])] });
  devices.found = devices.found.filter((x) => x.kind !== kind);
  // Keep searching while the other device is still to be chosen.
  if (!devices.found.length && (d?.via === 'ant' || devices.antState.state !== 'scanning')) await devices.connectAnt();
  render();
}

async function pairBle(kind: SavedDevice['kind']): Promise<void> {
  bleNote = '';
  bleFound = [];
  blePicking = kind;
  picked = '';
  devices.searching = true;
  window.api.pickBle(''); // ends a search for known devices
  render();
  try {
    await useDevice(kind, await devices.connectBle(kind, () => picked));
  } catch (e) {
    const { name, message } = e as Error;
    bleNote = name === 'NotFoundError' ? 'No Bluetooth device was chosen. Check that Bluetooth is on and that no other app is using the device.'
      : `Could not connect over Bluetooth: ${message}`;
  }
  blePicking = null;
  devices.searching = false;
  render();
}

/* ---------- history and settings ---------- */

function historyTab(): HTMLElement {
  const inPart = (r: RideWithEfforts) => {
    const part = partOf(r, courses.find((c) => c.file.id === r.courseId));
    return part ? `, ${partText(part)}` : '';
  };
  if (!rides.length) return h('p', { class: 'empty' }, 'Your rides will be listed here once you have finished one.');
  return h('div', { class: 'history-layout' }, rides.some((r) => !r.demo) ? trainingView(rides, settings.ftp, settings.weeklyGoal, (weeklyGoal) => void save({ weeklyGoal }).then(render)) : null, h('h2', {}, 'All rides'), h('table', {},
    h('thead', {}, h('tr', {}, ...['Date', 'Course', 'Distance', 'Time', 'Climbed', 'kJ', 'Avg watts', 'Avg bpm', ''].map((t) => h('th', {}, t)))),
    h('tbody', {}, ...rides.map((r) => h('tr', {},
      h('td', {}, fmt.date(r.startedAt)), h('td', {}, `${r.workout ? `${r.workout.name}, ` : ''}${r.courseName}${r.workout ? '' : inPart(r)}${r.race?.results ? `, race: ${fmt.place(r.race.results.findIndex((x) => x.you) + 1)} of ${r.race.results.length}` : ''}${r.demo ? ' (no trainer)' : ''}`),
      h('td', {}, fmt.distU(r.distance)), h('td', {}, fmt.time(r.seconds)), h('td', {}, fmt.height(r.ascent)),
      h('td', {}, Math.round(r.kilojoules).toLocaleString()), h('td', {}, String(r.avgPower)), h('td', {}, r.avgHr ? String(r.avgHr) : '--'),
      h('td', { class: 'row' },
        h('button', { onClick: () => void openPastRide(r.id) }, 'Summary'),
        h('button', { onClick: () => showFit(r.id) }, 'Show FIT file'),
        garminRide(r, true),
        h('button', { class: 'danger', onClick: () => deleteRide(r, render) }, 'Delete')))))));
}

/** Weight, bike weight, FTP and units. */
function bodyFields(): HTMLElement[] {
  const lb = settings.units === 'imperial';
  const weight = (label: string, key: 'riderKg' | 'bikeKg', lo: number, hi: number) => {
    const k = lb ? 2.20462 : 1;
    return numberField(`${label} (${lb ? 'lb' : 'kg'})`, Math.round(settings[key] * k * 10) / 10, Math.round(lo * k), Math.round(hi * k),
      (v) => void save({ [key]: v / k }), 0.1);
  };
  return [
    weight('Your weight, dressed to ride', 'riderKg', 30, 200), weight('Bike weight, with bottles and bags', 'bikeKg', 4, 30),
    numberField('FTP, the watts you can hold for an hour', settings.ftp, FTP_RANGE.min, FTP_RANGE.max, (v) => void save({ ftp: v })),
    h('label', {}, 'Units', h('select', { onChange: (e: Event) => void save({ units: (e.target as HTMLSelectElement).value as Settings['units'] }).then(render) },
      h('option', { value: 'metric', selected: !lb }, 'Kilometres and kilograms'), h('option', { value: 'imperial', selected: lb }, 'Miles and pounds'))),
  ];
}

/** Kept through redraws while the updater reports its progress. */
let typedKey = '';

function updatePanel(): HTMLElement {
  const text = {
    off: 'Updates work in the installed app.', checking: 'Looking for a newer version…', latest: 'This is the newest version.',
    needsKey: 'The downloads are private, so the app needs a GitHub key to see them.',
    downloading: `Downloading version ${'version' in update ? update.version : ''}…`, ready: `Version ${'version' in update ? update.version : ''} is ready.`,
    error: 'message' in update ? update.message : '',
  }[update.state];
  const key = h('input', { type: 'password', autocomplete: 'off', placeholder: 'github_pat_…', value: typedKey, onInput: () => { typedKey = key.value; } });
  const askForKey = update.state === 'needsKey' || update.state === 'error';
  return h('div', { class: 'panel settings-form' },
    h('h2', {}, `Version ${window.api.version}`),
    h('p', { class: update.state === 'error' ? 'status lost' : 'status' }, text),
    askForKey ? h('label', {}, 'GitHub key', key,
      h('span', { class: 'small' }, 'Use a fine-grained key that can only read the Cycling-Trainer repository. It is stored encrypted on this PC.')) : null,
    h('div', { class: 'row' },
      askForKey ? h('button', { class: 'primary', onClick: () => {
        window.api.setUpdateKey(key.value).then(() => { typedKey = ''; }).catch((e: Error) => notice(e.message.replace(/^.*?Error: /, '')));
      } }, 'Save key') : null,
      update.state === 'ready' ? h('button', { class: 'primary', onClick: () => void window.api.installUpdate() }, 'Restart and update')
        : h('button', { disabled: ['off', 'checking', 'downloading'].includes(update.state), onClick: () => void window.api.checkForUpdate() }, 'Check for updates')));
}

const preview = new RiderPreview();

/** Your rider and bike, with a picture that follows every choice. */
function lookFields(): HTMLElement[] {
  const redraw = () => { preview.show(settings).catch(() => { preview.el.hidden = true; }); };
  const keep = (patch: Partial<Settings>) => { void save(patch); redraw(); };
  const wear = (patch: Partial<RiderLook>) => keep({ look: { ...settings.look, ...patch } });
  const choose = <T extends string>(label: string, list: readonly { id: T; name: string }[], now: T, set: (v: T) => void) =>
    h('label', {}, label, h('select', { onChange: (e: Event) => set((e.target as HTMLSelectElement).value as T) },
      ...list.map((c) => h('option', { value: c.id, selected: c.id === now }, c.name))));
  const color = (label: string, now: string, set: (v: string) => void) =>
    h('label', {}, label, h('input', { type: 'color', value: now, onChange: (e: Event) => set((e.target as HTMLInputElement).value) }));
  const { look } = settings;
  redraw();
  return [
    preview.el,
    h('div', { class: 'look' },
      choose('Jersey', JERSEYS, look.jersey, (jersey) => wear({ jersey })),
      choose('Helmet', HELMETS, look.helmet, (helmet) => wear({ helmet })),
      color('Jersey colour', look.jerseyColor, (jerseyColor) => wear({ jerseyColor })),
      color('Second jersey colour', look.trimColor, (trimColor) => wear({ trimColor })),
      color('Helmet colour', look.helmetColor, (helmetColor) => wear({ helmetColor })),
      color('Bike colour', settings.bikeColor, (bikeColor) => keep({ bikeColor })),
      choose('Rider', [{ id: 'm', name: 'Man' }, { id: 'f', name: 'Woman' }], look.body, (body) => wear({ body })),
      choose('Skin', SKINS, look.skin, (skin) => wear({ skin })),
      choose('Hair', HAIRS, look.hair, (hair) => wear({ hair }))),
    choose('Your bike in the ride', BIKES, settings.bike, (bike: BikeId) => keep({ bike })),
    h('span', { class: 'small' }, 'These change the look only, not your speed.'),
  ];
}

/** The voice for spoken cues, with a button to hear it. */
function voicePanel(): HTMLElement {
  const { voice } = settings;
  const set = (patch: Partial<Settings['voice']>) => save({ voice: { ...settings.voice, ...patch } });
  const voices = localVoices();
  const now = pickVoice(voices, voice.name);
  return h('section', { class: 'panel settings-form' }, h('h2', {}, 'Voice'),
    h('span', { class: 'small' }, now ? 'Tells you what comes next, so you do not have to read it. Set the loudness to 0% for no voice.'
      : 'Windows has no English voice installed, so nothing is spoken. Add one in the Windows settings, under Time and language, Speech.'),
    percentField('Voice loudness', voice.loudness, (v) => void set({ loudness: v })),
    now ? h('label', {}, 'Speaker', h('select', { onChange: (e: Event) => void set({ name: (e.target as HTMLSelectElement).value }) },
      ...voices.map((v) => h('option', { value: v.name, selected: v === now }, v.name)))) : null,
    ...CUES.map(({ id, name }) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !voice.off.includes(id),
      onChange: (e: Event) => void set({ off: (e.target as HTMLInputElement).checked ? settings.voice.off.filter((x) => x !== id) : [...settings.voice.off, id] }) }), name)),
    now ? h('div', {}, h('button', { onClick: () => new Voice({ ...settings.voice, off: [] }, settings.loudness).say({ kind: 'climbs', text: 'Climb in 300 metres. 2.4 kilometres at 6 percent.' }) }, 'Hear the voice')) : null);
}

function settingsTab(): HTMLElement {
  const group = (title: string, ...fields: HTMLElement[]) => h('section', { class: 'panel settings-form' }, h('h2', {}, title), ...fields);
  const note = (text: string) => h('span', { class: 'small' }, text);
  const lastPicture = rides.find((r) => r.picture)?.picture;
  return h('div', { class: 'settings-layout' },
    h('div', {},
      group('You and your bike', ...bodyFields()),
      group('Trainer and speed',
        h('div', {}, percentField('Hill strength on the trainer', settings.trainerFeel, (v) => void save({ trainerFeel: v })),
          note('Keep this at 100% to match outdoors. Lower it for easier gearing on steep climbs. Your speed on screen always uses the real hill. You can also change it when you pause a ride.')),
        h('div', {}, numberField('Air drag (CdA, m²)', settings.cda, 0.15, 0.7, (v) => void save({ cda: v }), 0.005),
          note('About 0.32 with hands on the hoods and 0.25 on aero bars. This matters most on flat roads.')),
        h('div', {}, numberField('Rolling resistance (Crr)', settings.crr, 0.002, 0.012, (v) => void save({ crr: v }), 0.0005),
          note('About 0.005 for road tyres on ordinary asphalt and 0.004 on very smooth roads.')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.drafting,
          onChange: (e: Event) => void save({ drafting: (e.target as HTMLInputElement).checked }) }), 'Draft behind simulated riders, which makes you faster for the same power')),
      group('Numbers on the ride screen', note('Your watts always show.'),
        h('div', { class: 'numbers' }, ...RIDE_NUMBERS.map(({ id, name }) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: !settings.hidden.includes(id), onChange: (e: Event) => void save({
            hidden: (e.target as HTMLInputElement).checked ? settings.hidden.filter((x) => x !== id) : [...settings.hidden, id] }) }), name))))),
    h('div', {},
      group('Your look in the ride', ...lookFields()),
      remotePanel()),
    h('div', {},
      group('Sound',
        percentField('Everything', settings.loudness, (v) => void save({ loudness: v })),
        ...VOLUMES.map(({ id, name }) => percentField(name, settings.volumes[id], (v) => void save({ volumes: { ...settings.volumes, [id]: v } }))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.sound,
          onChange: (e: Event) => void save({ sound: (e.target as HTMLInputElement).checked }) }), 'Play a chime for segments and workout steps')),
      voicePanel(),
      group('Picture',
        h('label', {}, 'Graphics', h('select', { onChange: (e: Event) => void save({ graphics: (e.target as HTMLSelectElement).value as Settings['graphics'] }) },
          h('option', { value: 'full', selected: settings.graphics === 'full' }, 'Full detail'),
          h('option', { value: 'light', selected: settings.graphics === 'light' }, 'Lighter, for slower PCs')),
          note('The ride draws less by itself when your graphics card gets too busy, and more again when it has room.'),
          lastPicture ? note(`Last ride. ${pictureText(lastPicture)}`) : null),
        h('div', {}, h('button', { onClick: () => { window.api.showPhotos().catch(() => notice('The folder could not be opened.')); } }, 'Show my ride photos')),
        note('Press P during a ride to take one.')),
      garminPanel(), updatePanel()));
}

/* ---------- start-up ---------- */

async function loadCourses(files = window.api.courses()): Promise<void> {
  courses = (await files).flatMap((f: CourseFile) => {
    try { return [openCourse(f)]; } catch { return []; }
  });
  // In the order the list shows them, shortest first within a group.
  const rank = (c: Course) => GROUPS.findIndex(([kind]) => kind === c.file.kind);
  courses.sort((a, b) => rank(a) - rank(b) || (a.file.kind === 'race' ? 0 : a.lapLength - b.lapLength));
}

async function main(): Promise<void> {
  const asked = window.api.settings();
  // Asked for now, so that they are read while the rest starts.
  const [courseFiles, pastRides] = [window.api.courses(), window.api.rides()];
  settings = await asked;
  setUnits(settings.units);
  devices = new Devices(settings);
  watchTyping();
  let last = '';
  devices.onChange = () => {
    // Redraw only on real changes, so a slider being dragged is not replaced under the pointer.
    const now = JSON.stringify([devices.link, devices.antState, devices.found, devices.uncalibrated]);
    if (now === last) return;
    last = now;
    // The builder holds half-typed values, so only the connection buttons above it are renewed.
    if (tab === 'workouts' && workouts.editing) renewLinks();
    else refresh();
  };
  window.api.onEndRide(() => riding?.end());
  window.api.onRemote((c) => riding?.remote(c));
  window.api.onUpdate((s) => {
    update = s;
    if (tab === 'settings') refresh();
    else renewLinks();
  });
  update = await window.api.updateStatus();
  await startGarmin();
  await startRemote();
  window.api.onBleFound((list) => { bleFound = list; if (blePicking) render(); });
  window.reconnectBle = async (kind) => { await devices.connectBle(kind, () => devices.saved(kind)?.id ?? ''); };
  onVoices(() => { if (tab === 'settings') refresh(); });
  await loadCourses(courseFiles);
  await workouts.load();
  rides = await pastRides;
  selectCourse(courses.find((c) => c.file.id === settings.courseId) ?? firstCourse());
  window.addEventListener('resize', () => { if (tab === 'ride' || tab === 'workouts') refresh(); });
  render();
  const cutOff = await window.api.recovered();
  if (cutOff) offerToContinue(cutOff);
  loadAhead([settings.bike, ...Array.from({ length: settings.bots }, (_, i) => botBike(i).bike)]);
  await devices.connectAnt();
}

main().catch((e: Error) => {
  root.replaceChildren(h('main', { class: 'loading', role: 'alert' },
    h('p', {}, `Cycling Trainer could not start: ${e.message} Your rides are safe on this PC. Close the app and start it again.`)));
});
