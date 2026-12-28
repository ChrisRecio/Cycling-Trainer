import type { RideWithEfforts, Settings, UpdateStatus } from '../../shared/api';
import { DEFAULT_SETTINGS } from '../../shared/api';
import type { Course, CourseFile } from '../../shared/course';
import { rank } from '../../shared/courseOrder';
import { openCourse } from '../../shared/roads';
import { lapTime } from '../../shared/rideTime';
import { Devices } from '../devices';
import { confirmDelete, notice } from '../ui/dialogs';
import { h, setUnits } from '../ui/dom';
import { RacesTab } from '../ui/races';
import { WorkoutsTab } from '../workouts/workouts';
import type { App, Page, Tab } from './app';
import { Choice } from './choice';
import { linkText, toTrainer, trainerHint, trainerReady } from './trainer';

const TABS: [Tab, string][] = [
  ['ride', 'Ride'], ['races', 'Races'], ['workouts', 'Workouts'], ['devices', 'Trainer and sensors'], ['history', 'Past rides'],
    ['settings', 'Settings'],
];

/** What covers the tabs, so that nothing draws them again underneath. */
export interface Cover { riding: boolean; loading: boolean; summary: boolean }

/** Holds what the pages share, and draws the page that is open. */
export class Shell implements App {
  courses: Course[] = [];
  rides: RideWithEfforts[] = [];
  update: UpdateStatus = { state: 'off' };
  tab: Tab = 'ride';
  readonly devices: Devices;
  readonly choice = new Choice();
  readonly covered: Cover = { riding: false, loading: false, summary: false };
  readonly workouts: WorkoutsTab;
  private pages!: Record<Tab, Page>;
  private rider!: Pick<App, 'start' | 'openRide'>;
  private shownTab: Tab | null = null;
  /** Something changed that could not be drawn yet. */
  private stale = false;
  private pressing = false;
  /** The field whose value has been handed over, though the cursor may still be in it. */
  private committed: EventTarget | null = null;

  constructor(readonly root: HTMLElement, public settings: Settings) {
    setUnits(settings.units);
    this.devices = new Devices(settings);
    this.workouts = this.workoutsTab();
    this.watchTyping();
  }

  /** The pages need the shell and the shell needs them, so they come second. */
  open(rider: Pick<App, 'start' | 'openRide'>, pages: Omit<Record<Tab, Page>, 'races' | 'workouts'>): void {
    this.rider = rider;
    this.pages = { ...pages, races: this.racesTab(), workouts: this.workouts };
  }

  get firstCourse(): Course { return this.courses.find((c) => c.file.id === 'ironman-lake-placid') ?? this.courses[0]; }
  get course(): Course { return this.courses.find((c) => c.file.id === this.choice.courseId) ?? this.firstCourse; }
  get summaryOpen(): boolean { return this.covered.summary; }

  readonly start: App['start'] = (...ride) => this.rider.start(...ride);
  readonly openRide: App['openRide'] = (id, back) => this.rider.openRide(id, back);

  readonly save = async (patch: Partial<Settings>): Promise<void> => {
    // Taken over at once, so a second change made before the first is on disk does not undo it.
    const mine = this.settings = { ...this.settings, ...patch };
    const clean = await window.api.saveSettings(mine);
    if (this.settings === mine) this.settings = clean;
    setUnits(this.settings.units);
    this.devices.setSettings(this.settings);
  };

  readonly loadCourses = async (files: Promise<CourseFile[]> = window.api.courses()): Promise<void> => {
    this.courses = (await files).flatMap((f) => {
      try { return [openCourse(f)]; } catch { return []; }
    });
    // In the order the list shows them, shortest first within a group.
    this.courses.sort((a, b) => rank(a) - rank(b) || (a.file.kind === 'race' ? 0 : a.lapLength - b.lapLength));
  };

  readonly loadRides = async (rides: Promise<RideWithEfforts[]> = window.api.rides()): Promise<void> => { this.rides = await rides; };

  readonly whenShown = (fn: () => void): void => { this.root.addEventListener('shown', fn, { once: true }); };

  readonly go = (next: Tab): void => {
    const leaving = this.tab;
    this.tab = next;
    if (leaving === 'devices' && next !== 'devices') void this.devices.connectAnt();
    this.render();
  };

  /** Replaces the whole page, for what covers the tabs. */
  show(...content: HTMLElement[]): void { this.root.replaceChildren(...content); }

  /** A redraw now would throw away what is being typed, or take a button from under the pointer. */
  private busy(): boolean {
    const at = document.activeElement;
    return this.pressing || (at !== this.committed && !!at?.matches('main :is(input:not([type=checkbox], [type=search]), select)'));
  }

  /** Redraw for something the rider did not do, such as a sensor waking up. */
  refresh(): void {
    if (!this.busy()) {
      this.render();
      return;
    }
    this.stale = true;
    this.renewLinks();
  }

  renewLinks(): void { this.root.querySelector('.links')?.replaceWith(this.links()); }

  private watchTyping(): void {
    // A click arrives just after the button is let go, so wait for it to be dealt with.
    const catchUp = () => setTimeout(() => { if (this.stale && !this.busy()) this.render(); });
    this.root.addEventListener('focusin', () => { this.committed = null; });
    this.root.addEventListener('input', () => { this.committed = null; });
    this.root.addEventListener('change', (e) => { this.committed = e.target; catchUp(); });
    this.root.addEventListener('focusout', catchUp);
    window.addEventListener('pointerdown', () => { this.pressing = true; });
    for (const over of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(over, () => { this.pressing = false; catchUp(); });
  }

  readonly render = (): void => {
    const { covered, root, tab } = this;
    if (covered.riding || covered.loading || covered.summary) return;
    this.stale = false;
    if (this.shownTab && this.shownTab !== tab) this.pages[this.shownTab].leave?.();
    const body = this.pages[tab].view();
    // Searching goes on through a redraw.
    const at = document.activeElement;
    const searching = at instanceof HTMLInputElement && at.type === 'search' ? [at.selectionStart, at.selectionEnd] as const : null;
    const scrolled = this.shownTab === tab ? root.querySelector('.course-list')?.scrollTop ?? 0 : 0;
    this.shownTab = tab;
    this.show(
      h('header', {},
        h('h1', {}, 'Cycling Trainer', h('span', { class: 'version' }, window.api.version)),
        h('nav', {}, ...TABS.map(([id, name]) => h('button', {
          class: id === tab ? 'tab on' : 'tab', 'aria-current': id === tab ? 'page' : undefined, onClick: () => this.go(id),
        }, name))),
        this.links()),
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
  };

  private links(): HTMLElement {
    const { update } = this;
    const chip = (kind: 'trainer' | 'heartRate', name: string) => h('button', {
      class: `chip ${this.devices.link[kind]}`, onClick: () => (kind === 'trainer' ? toTrainer(this) : this.go('devices')),
    }, `${name}: ${linkText(this, kind)}`);
    return h('div', { class: 'links' },
      update.state === 'ready'
        ? h('button', { class: 'chip ready', onClick: () => void window.api.installUpdate() },
          `Restart to update to ${update.version}`) : null,
      chip('trainer', 'Trainer'), chip('heartRate', 'Heart rate'));
  }

  private workoutsTab(): WorkoutsTab {
    return new WorkoutsTab({
      rides: () => this.rides,
      settings: () => this.settings,
      saveFtp: (ftp) => this.save({ ftp }),
      courses: () => this.courses, course: () => this.course, selectCourse: (c) => this.choice.select(c),
      trainerReady: () => trainerReady(this),
      trainerHint: () => trainerHint(this),
      start: (w, demo) => void this.start(demo, w),
      redraw: this.render, whenShown: this.whenShown,
      confirm: (text, label, act) => confirmDelete(text, label, act), notice,
    });
  }

  private racesTab(): RacesTab {
    return new RacesTab({
      season: () => this.settings.season, saveSeason: (season) => this.save({ season }),
      rides: () => this.rides, courses: () => this.courses.filter((c) => !c.endless),
      riders: () => this.settings.bots || DEFAULT_SETTINGS.bots, lapSeconds: (c) => lapTime(this.settings, c),
      trainerReady: () => trainerReady(this), trainerHint: () => trainerHint(this),
      start: (stage, demo) => {
        const { courseId, laps } = this.settings.season!.stages[stage];
        this.choice.select(this.courses.find((c) => c.file.id === courseId)!);
        this.choice.laps = laps;
        void this.start(demo, undefined, undefined, stage);
      },
      openRide: (id) => void this.openRide(id, 'races'),
      redraw: this.render, confirm: (text, label, act) => confirmDelete(text, label, act, 'Keep this one'),
    });
  }
}
