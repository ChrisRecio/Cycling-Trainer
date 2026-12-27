import type { PacingPlan } from '../../shared/pacing';
import type { RideNumber, Settings } from '../../shared/api';
import type { Course } from '../../shared/course';
import { Announcer, JUNCTION_SEEN, type Cue } from '../../shared/cues';
import { LOCK_STEP, PowerLock } from '../../shared/powerHold';
import { FrameLog } from '../../shared/frames';
import { placeOf, SAMPLE_KEYS, type Ride, type RideSamples } from '../../shared/rides';
import { FuelReminders, reminderText, type Fuel, type Reminder } from '../../shared/rehearsal';
import type { PaceState } from '../../shared/pace';
import type { RemoteCommand, RemoteState } from '../../shared/remote';
import { rivalOf } from '../../shared/rivals';
import type { Segment } from '../../shared/segments';
import type { RiderInput, RideSession } from '../../shared/session';
import type { Way } from '../../shared/roads';
import type { Heard } from '../../shared/sounds';
import { pickSeason } from '../../shared/timeOfYear';
import { pickWeather } from '../../shared/weather';
import { lengthOf, onTarget, previewBlocks, SCALE, type RunEvent } from '../../shared/workout';
import type { Devices, Link } from '../devices';
import { LANE, ownLook, World, type WorldAssets } from '../world/world';
import { dot, drawEffort, drawHeart, drawMap, drawProfile, drawRoads, drawTicks, drawWorkout, effortColor, gradeColor, zoneName } from './charts';
import { fmt, h, percentField } from './dom';
import { RideSound } from './sound';
import { Voice } from './voice';

const LOG_EVERY = 5; // seconds of riding between crash-safe saves
const AHEAD = 4000;
const MAX_STEP = 0.1;
const ATTACK_SEEN = 150; // metres
const PEEK = 8000; // ms that a far junction shows after pressing an arrow
const REMINDER_FOR = 60; // seconds of riding that a reminder stays on the plan's card
const HINTS_FOR = 40; // seconds of riding before the list of keys goes away
/** Shortest time between drawn frames, ms. A 60 Hz screen draws every frame; a 144 Hz one every second frame, so the graphics card can rest. */
const FRAME_GAP = 13;
/** The same while paused, when nothing moves. */
const PAUSED_GAP = 500;

export interface RideScreenOptions {
  session: RideSession;
  plan: PacingPlan | null;
  /** What to be reminded to eat and drink while on the plan. */
  fuel: Fuel | null;
  course: Course;
  /** What the world is drawn from: the course, or all the roads it is part of. */
  scenery: Course;
  assets: WorldAssets;
  settings: Settings;
  devices: Devices;
  demo: boolean;
  /** Earlier times on each segment, fastest first. */
  times: Map<string, number[]>;
  /** The rider changed something from the pause menu, or a test arrived at a new FTP. */
  onSettings: (patch: Partial<Settings>) => Promise<void>;
  onDone: (ride: Ride) => void;
}

/** The ride itself: moves the session along, draws the world and keeps the display current. */
export class RideScreen {
  readonly el: HTMLElement;
  private readonly world: World;
  private last = performance.now();
  private raf = 0;
  private drawnAt = 0;
  /** When recent frames were drawn, for the frame rate display. */
  private frames: number[] = [];
  private readonly frameLog = new FrameLog();
  private wasPaused = true;
  private readonly rate = h('span', { hidden: true });
  private readonly hints = h('span', {});
  private readonly keys = h('ul', { class: 'keys' });
  private readonly feel: HTMLElement;
  private readonly tuckButton = h('button', { hidden: true, onClick: () => this.toggleTuck() }, 'Get on the aero bars (A)');
  private background: ReturnType<typeof setInterval> | undefined;
  private readonly forPhones = setInterval(() => window.api.remoteShow(this.remoteState()), 500);
  private hudAt = 0;
  private gradeAt = 0;
  private logged = 0;
  private logging = false;
  private demoPower: number;
  private readonly startedAt: number;
  private readonly hintBar = h('div', { class: 'hints' }, this.hints, this.rate);
  private ended = false;
  private readonly text = new Map<string, HTMLElement>();
  private readonly lapProfile = h('canvas', { class: 'lap-profile' });
  private readonly aheadProfile = h('canvas', { class: 'ahead-profile' });
  private readonly map = h('canvas', { class: 'mini-map' });
  private readonly segmentCard = h('div', { class: 'segment-card', hidden: true });
  private readonly turnText = h('span', {});
  private readonly turnWays = h('div', { class: 'ways' });
  private readonly turnCard = h('div', { class: 'turn-card', role: 'status', hidden: true }, this.turnText, this.turnWays);
  private turnKey = '';
  private peekUntil = 0;
  private readonly raceCard = h('div', { class: 'pace-card with' });
  private readonly paceCard = h('div', { class: 'pace-card' });
  private paceState: PaceState = 'with';
  private readonly nearby = h('ol', { class: 'nearby' });
  private readonly toasts = h('div', { class: 'toasts', role: 'status' });
  private readonly banner = h('div', { class: 'banner', role: 'status', hidden: true });
  private readonly lock = new PowerLock();
  private readonly lockCard = h('div', { class: 'workout-card', hidden: true });
  private readonly planCard = h('div', { class: 'workout-card', hidden: true });
  private readonly reminders: FuelReminders | null;
  private reminded: { text: string; until: number } | null = null;
  private readonly finishCard = h('div', { class: 'workout-card', hidden: true });
  private readonly workoutChart = h('canvas', { class: 'workout-progress' });
  private readonly effort = h('canvas', { class: 'effort', title: 'Your power over the last five minutes. The dashed line is your FTP.' });
  private readonly heartGraph = h('canvas', { class: 'effort heart', title: 'Your heart rate over the last five minutes.' });
  private readonly workoutText = h('div', { class: 'workout-text' });
  private readonly intensity = h('b', {});
  private readonly holdButton = h('button', { title: 'Let the trainer hold the target, or follow the road (T)', onClick: () => this.workoutKey('t') });
  private readonly workoutKeys = h('div', { class: 'workout-keys' },
    h('button', { title: 'Easier (down arrow)', 'aria-label': 'Easier', onClick: () => this.workoutKey('arrowdown') }, '−'), this.intensity,
    h('button', { title: 'Harder (up arrow)', 'aria-label': 'Harder', onClick: () => this.workoutKey('arrowup') }, '+'),
    h('button', { title: 'Add a minute to this step (M)', onClick: () => this.workoutKey('m') }, '+1 min'),
    h('button', { title: 'Skip the rest of this step (N)', onClick: () => this.workoutKey('n') }, 'Skip'), this.holdButton);
  private readonly endTest = h('button', { hidden: true, onClick: () => { this.togglePause(); this.finishRamp(); } }, 'I am done, work out my FTP');
  private readonly pauseMenu: HTMLElement;
  private readonly sound: RideSound;
  private readonly voice: Voice;
  private readonly announcer: Announcer;

  constructor(private readonly o: RideScreenOptions) {
    const { session } = o;
    this.demoPower = Math.round(o.settings.ftp * 0.7);
    this.startedAt = session.time;
    this.reminders = o.fuel && new FuelReminders(o.fuel, session.time);
    const weather = pickWeather(o.settings.weather);
    const shown = (id: RideNumber) => !o.settings.hidden.includes(id);
    const cell = (key: RideNumber | 'power', label: string, cls = '') => {
      const v = h('b', {}, '0');
      this.text.set(key, v);
      if (key !== 'power' && !shown(key)) return null;
      return h('div', { class: `cell ${cls}` }, v, h('span', {}, label));
    };
    this.feel = percentField('Hill strength on the trainer', o.settings.trainerFeel, (v) => this.change({ trainerFeel: v }));
    this.pauseMenu = h('div', { class: 'pause', hidden: true },
      h('div', { class: 'panel' },
        h('h2', {}, 'Paused'),
        h('button', { class: 'primary', onClick: () => this.togglePause() }, 'Keep riding'),
        this.endTest,
        h('button', { onClick: () => this.end() }, 'End and save ride'),
        this.feel,
        percentField('Sound', o.settings.loudness, (v) => { this.sound.loudness = v; this.voice.loudness = v; this.change({ loudness: v }); }),
        percentField('Voice', o.settings.voice.loudness, (v) => { this.voice.settings = { ...this.voice.settings, loudness: v }; this.change({ voice: this.voice.settings }); }),
        this.keys));
    const top = [
      cell('speed', fmt.speedUnit()), cell('avgSpeed', `avg ${fmt.speedUnit()}`), cell('grade', 'gradient', 'grade'), cell('dist', `${fmt.distUnit()} ridden`),
      cell('left', session.trail ? `${fmt.distUnit()} to junction` : `${fmt.distUnit()} to go`), cell('time', 'time'), cell('ascent', 'climbed')];
    const host = h('div', { class: 'world' });
    this.el = h('section', { class: 'ride' }, host,
      h('div', { class: 'left-column' },
        h('div', { class: 'hud-left' },
          cell('power', 'watts', 'big'),
          cell('hr', 'bpm', 'hr'), cell('cadence', 'rpm'),
          cell('kj', 'kJ'), cell('avgPower', 'avg watts'),
          cell('wkg', 'W/kg'), cell('zone', 'power zone', 'zone'),
          shown('powerGraph') ? this.effort : null, shown('heartGraph') ? this.heartGraph : null),
        session.workout ? h('div', { class: 'workout-card' }, this.workoutText, this.workoutChart, this.workoutKeys) : null,
        this.lockCard, this.planCard, this.finishCard),
      top.some(Boolean) ? h('div', { class: 'hud-top' }, ...top) : null,
      h('div', { class: 'centre-cards' }, this.segmentCard, this.turnCard),
      h('div', { class: 'hud-right' }, this.map, session.race ? this.raceCard : null, session.pace ? this.paceCard : null, this.nearby),
      h('div', { class: 'hud-bottom' }, this.aheadProfile, session.trail ? null : this.lapProfile),
      this.toasts, this.banner,
      h('div', { class: 'ride-buttons' }, this.tuckButton, h('button', { class: 'pause-button', onClick: () => { if (!session.paused) this.togglePause(); } }, 'Pause (Esc)')),
      this.hintBar,
      this.pauseMenu);
    this.el.style.visibility = 'hidden'; // until there is something to see
    document.body.append(this.el);
    this.world = new World(o.scenery, session, host, o.assets, o.settings.graphics, ownLook(o.settings), weather, pickSeason(o.settings.timeOfYear, o.scenery.file.points[0][1]));
    const { heard } = this.world;
    this.sound = new RideSound(new AudioContext(), o.settings.volumes, heard.weather, o.settings.loudness, heard.birds);
    this.voice = new Voice(o.settings.voice, o.settings.loudness, (talking) => { this.sound.talking = talking; });
    this.announcer = new Announcer(session, o.settings.units === 'imperial');
    this.tuckButton.hidden = !this.world.canTuck;
  }

  /** Builds the start of the course, then shows it and sets off. */
  async start(): Promise<void> {
    const { session } = this.o;
    await this.world.open(session);
    this.el.style.visibility = '';
    window.addEventListener('keydown', this.key);
    const { samples: _samples, efforts: _efforts, ...header } = session.toRide();
    window.api.beginRide(header).catch(this.notBackedUp);
    this.background = setInterval(() => {
      // Keeps the ride moving when the window is minimised and drawing stops.
      if (performance.now() - this.last > 300) this.advance();
    }, 250);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now = performance.now()): void => {
    this.raf = requestAnimationFrame(this.frame);
    const { paused } = this.o.session;
    const gap = now - this.drawnAt;
    if (gap < (paused ? PAUSED_GAP : FRAME_GAP)) return;
    this.drawnAt = now;
    this.frames.push(now);
    const dt = this.advance();
    if (this.ended) return;
    this.world.render(this.o.session, paused ? 0 : dt);
    if (!paused && !this.wasPaused) {
      this.frameLog.add(gap, this.world.sharpness);
      for (const ms of this.world.cardTimes) this.frameLog.addCard(ms);
    }
    this.wasPaused = paused;
    if (performance.now() - this.hudAt > 200) { this.hudAt = performance.now(); this.drawHud(); this.showRate(now); }
  };

  /** Frames drawn in the last second, the longest wait between two of them, and the sharpness. */
  private showRate(now: number): void {
    this.frames = this.frames.filter((t) => t > now - 1000);
    if (this.rate.hidden) return;
    const longest = this.frames.reduce((most, t, i) => (i ? Math.max(most, t - this.frames[i - 1]) : 0), 0);
    this.rate.textContent = `${this.frames.length} fps, slowest frame ${Math.round(longest)} ms, sharpness ${Math.round(this.world.sharpness * 100)}%${this.world.cardMs ? `, graphics card ${this.world.cardMs.toFixed(1)} ms a frame, detail ${this.world.detailStep}` : ''}`;
  }

  private input(): RiderInput {
    if (!this.o.demo) return this.o.devices.read();
    const { ftp } = this.o.settings;
    const run = this.o.session.workout;
    // The pretend rider follows the workout and gives in a third above FTP, as a real one would.
    if (run && run.target !== null) this.demoPower = run.inRamp && run.target > ftp * 1.35 ? 0 : run.target;
    else if (run && this.demoPower < ftp * 0.7) this.demoPower = Math.round(ftp * 0.7);
    if (this.planned) this.demoPower = this.o.plan!.target(this.o.session.distance);
    if (this.lock.watts !== null) this.demoPower = this.lock.watts;
    const wobble = 1 + 0.03 * Math.sin(performance.now() / 900);
    return {
      power: Math.round(this.demoPower * wobble), cadence: this.demoPower ? 86 : 0,
      hr: Math.round(95 + 70 * Math.min(1.1, this.demoPower / ftp)),
    };
  }

  private advance(): number {
    const now = performance.now();
    const dt = Math.min(2, (now - this.last) / 1000); // a sleeping PC is not a ride
    this.last = now;
    if (this.ended) return 0;
    this.step(dt, this.input());
    if (!this.ended) this.sound.update(this.heard(), dt);
    return dt;
  }

  private heard(): Heard | null {
    const { session } = this.o;
    if (session.paused) return null;
    let other: Heard['other'] = null;
    for (const b of session.bots.bots) {
      if (b.on || b.dir !== session.dir) continue;
      const ahead = (b.d - session.distance) * session.dir;
      if (!other || Math.abs(ahead) < Math.abs(other.ahead)) other = { ahead, right: b.offset - LANE, speed: b.speed, coasting: !b.cadence };
    }
    const { cadence, power } = session.input;
    return { speed: session.speed, cadence: cadence || (power > 0 ? 80 : 0), power, drafting: session.drafting, other };
  }

  /** Split from the clock so tests can ride quickly. */
  step(seconds: number, input: RiderInput): void {
    const { session } = this.o;
    for (let left = seconds; left > 1e-6; left -= MAX_STEP) {
      const effort = session.tick(Math.min(MAX_STEP, left), input);
      if (effort) this.celebrate(effort.segmentId, effort.seconds);
      for (const e of session.workoutEvents.splice(0)) this.onWorkout(e);
      const due = this.planned && this.reminders?.due(session.time);
      if (due) this.remind(due);
    }
    this.say(this.announcer.update());
    this.lock.tick(seconds, input);
    if (performance.now() - this.gradeAt > 400) {
      this.gradeAt = performance.now();
      this.o.devices.setLoad((session.paused ? null : session.workout?.command ?? this.lock.command) ?? session.road(this.o.settings.trainerFeel));
    }
    if (session.samples.t.length - this.logged >= LOG_EVERY && !this.logging) void this.log();
    if (session.crossed && this.finishCard.hidden) this.atFinish(session.crossed.time);
    if (session.finished) this.end();
  }

  /** Time to eat or drink. */
  private remind(r: Reminder): void {
    const text = reminderText(r);
    this.reminded = { text, until: this.o.session.time + REMINDER_FOR };
    this.toast(text, true);
    this.chime(false);
    this.voice.say({ kind: 'fuel', text: `${text}.` });
  }

  /** The reminder just given, or how long until the next. */
  private fuelLine(): HTMLElement | null {
    const { time } = this.o.session;
    if (this.reminded && time < this.reminded.until) return h('strong', { class: 'fuel-now' }, this.reminded.text);
    const { carbs, fluid } = this.reminders?.next(time) ?? { carbs: null, fluid: null };
    const wait = [carbs !== null && `Eat in ${fmt.time(Math.ceil(carbs))}`, fluid !== null && `drink in ${fmt.time(Math.ceil(fluid))}`].filter(Boolean).join(', ');
    return wait ? h('span', {}, wait.charAt(0).toUpperCase() + wait.slice(1)) : null;
  }

  /** The ride goes on, so nobody has to stop dead at the line. */
  private atFinish(time: number): void {
    this.finishCard.hidden = false;
    this.finishCard.replaceChildren(h('div', { class: 'workout-text' },
      h('strong', {}, 'Finished'), h('div', { class: 'now' }, h('b', {}, fmt.time(time))),
      h('span', {}, 'Ride on to cool down. The ride ends and saves itself once you rest for a minute.')),
    h('button', { onClick: () => this.end() }, 'End and save ride'));
    const { place } = this.o.session;
    this.toast(`You finished ${place ? `${fmt.place(place)} ` : ''}in ${fmt.time(time)}`, true);
    this.chime(true);
  }

  /** Seconds that could not be written are sent again with the next ones. */
  private async log(): Promise<void> {
    const { samples, timer, workout } = this.o.session;
    const upTo = samples.t.length;
    const rows = Object.fromEntries(SAMPLE_KEYS.map((k) => [k, samples[k].slice(this.logged, upTo)])) as unknown as RideSamples;
    this.logging = true;
    try {
      await window.api.logRide(rows, [...timer.efforts], workout?.save(), this.o.session.trail?.route(this.o.session.distance));
      this.logged = upTo;
    } catch { this.notBackedUp(); }
    this.logging = false;
  }

  private warnedAt = -Infinity;
  private notBackedUp = (): void => {
    if (performance.now() - this.warnedAt < 60_000) return;
    this.warnedAt = performance.now();
    this.toast('This ride is not being backed up. Check that your disk has free space.');
  };

  private celebrate(id: string, seconds: number): void {
    const segment = this.o.session.timer.segments.find((s) => s.id === id)!;
    const earlier = this.o.times.get(id) ?? [];
    const best: number | undefined = earlier[0];
    const isBest = best === undefined || seconds < best;
    const place = `${fmt.place(placeOf(seconds, earlier))} of ${earlier.length + 1}`;
    this.say(this.announcer.effort(segment, seconds, best));
    this.o.times.set(id, [...earlier, seconds].sort((a, b) => a - b));
    this.toast(best === undefined ? `${segment.name}: ${fmt.time(seconds)}, first time on the board`
      : isBest ? `${segment.name}: ${fmt.time(seconds)}, new best by ${fmt.time(best - seconds)}`
        : `${segment.name}: ${fmt.time(seconds)}, ${place}, ${fmt.time(seconds - best)} off your best`, isBest);
    this.chime(isBest);
  }

  private onWorkout(e: RunEvent): void {
    const run = this.o.session.workout!;
    this.say(this.announcer.event(e));
    if (e.type === 'block') this.chime(false);
    else if (e.type === 'done') {
      this.toast('Workout complete. Keep riding if you like, or press Esc to end and save.', true);
      this.chime(true);
    } else if (this.o.demo) this.toast(`This try-out came to an FTP of ${e.ftp} W. Yours has not been changed.`, true);
    else {
      this.o.settings.ftp = e.ftp;
      this.o.onSettings({ ftp: e.ftp }).then(
        () => this.toast(`Your FTP is now ${e.ftp} W. It was ${run.ftp} W.`, true),
        () => this.toast(`Your FTP came to ${e.ftp} W, but it could not be saved. Set it under Workouts.`),
      );
    }
  }

  /** Use a setting from now on, and keep it for later rides. */
  private change(patch: Partial<Settings>): void {
    Object.assign(this.o.settings, patch);
    this.o.onSettings(patch).catch(() => this.toast('That could not be saved, so it lasts only for this ride.'));
  }

  /** The keys that do something right now. */
  private keyList(): [string, string][] {
    const { demo, session } = this.o;
    const list: [string | false, string][] = [
      [demo && !this.inWorkout && '↑ ↓', 'power'],
      [!!session.workout?.adjustable && '↑ ↓', 'intensity'], [!!session.workout?.adjustable && 'M', 'minute more'],
      [!!session.workout?.adjustable && 'N', 'next step'], [!!session.workout?.adjustable && 'T', 'trainer hold on or off'],
      [!this.inWorkout && 'L', 'hold power'],
      [this.world.canTuck && 'A', 'aero bars'], [!!session.pace && 'G', 'bring group back'],
      [!!session.trail && '← →', 'left or right'], [!session.racing && 'U', 'turn around'], ['C', 'camera'], ['P', 'photo'], ['H', 'hide numbers'], ['F', 'frame rate'], ['F11', 'full screen'], ['Esc', 'pause'],
    ];
    return list.filter((k): k is [string, string] => !!k[0]);
  }

  /** A workout decides the load itself until it is over. */
  private get inWorkout(): boolean { return !!this.o.session.workout && !this.o.session.workout.done; }

  /** Change the workout. True when the key meant something. */
  private workoutKey(key: string): boolean {
    const run = this.o.session.workout;
    (document.activeElement as HTMLElement | null)?.blur(); // so Space does not press a button again
    if (!run?.adjustable) return false;
    if (key === 'arrowup') run.setScale(run.scale + SCALE.step);
    else if (key === 'arrowdown') run.setScale(run.scale - SCALE.step);
    else if (key === 'm') run.extend(60);
    else if (key === 'n') for (const e of run.skip()) this.onWorkout(e);
    else if (key === 't') {
      run.hold = !run.hold;
      this.toast(run.hold ? 'The trainer holds your target power' : 'The trainer follows the road. Keep to the target yourself.');
    } else return false;
    this.drawWorkoutCard();
    return true;
  }

  private toggleLock(): void {
    this.lock.toggle(this.o.session.power3s, this.o.settings.ftp * 0.7);
    this.drawLock();
  }

  private drawLock(): void {
    const { watts } = this.lock;
    this.lockCard.hidden = watts === null;
    if (watts === null) return;
    this.lockCard.replaceChildren(h('div', { class: 'workout-text' },
      h('strong', {}, 'Holding your power'), h('div', { class: 'now' }, h('b', {}, `${watts} W`)),
      h('span', {}, `↑ ↓ change by ${LOCK_STEP} W`), h('span', {}, 'L goes back to the hills')));
  }

  private finishRamp(): void {
    for (const e of this.o.session.workout?.endRamp() ?? []) this.onWorkout(e);
  }

  private toast(text: string, gold = false): void {
    const t = h('div', { class: gold ? 'toast gold' : 'toast' }, text);
    this.toasts.append(t);
    setTimeout(() => t.remove(), 7000);
  }

  private say(cues: Cue[]): void { for (const c of cues) this.voice.say(c); }

  private chime(good: boolean): void {
    if (!this.o.settings.sound) return;
    this.sound.chime(good);
  }

  private key = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' && e.target instanceof HTMLInputElement) return; // a slider in the pause menu
    if (this.press(e)) e.preventDefault();
  };

  /** Do what a key stands for. True when it means something. */
  private press(e: Pick<KeyboardEvent, 'key' | 'repeat' | 'ctrlKey'>): boolean {
    this.drawnAt = 0; // show what it did at once, also while paused
    if (e.key === 'Escape') this.togglePause();
    else if (!this.o.session.paused && !e.ctrlKey && this.o.session.workout?.adjustable && ['arrowup', 'arrowdown', 'm', 'n', 't'].includes(e.key.toLowerCase())) {
      if (!e.repeat) this.workoutKey(e.key.toLowerCase());
    } else if (e.key.toLowerCase() === 'a') { if (!e.repeat) this.toggleTuck(); }
    else if (e.key.toLowerCase() === 'c') this.world.nextView();
    else if (e.key.toLowerCase() === 'p') { if (!e.repeat) void this.takePhoto(); }
    else if (e.key.toLowerCase() === 'e' && this.o.session.workout?.inRamp && !this.o.session.paused) this.finishRamp();
    else if (e.key.toLowerCase() === 'g' && this.o.session.pace) this.o.session.pace.rejoin(this.o.session.distance, this.o.session.speed, this.o.session.dir);
    else if (e.key.toLowerCase() === 'u') { if (!e.repeat) this.turnAround(); }
    else if (this.o.session.trail && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) this.steer(e.key === 'ArrowLeft' ? -1 : 1);
    else if (e.key.toLowerCase() === 'h') this.el.classList.toggle('bare');
    else if (e.key.toLowerCase() === 'f') this.rate.hidden = !this.rate.hidden;
    else if (e.key.toLowerCase() === 'l' && !e.repeat && !this.inWorkout) this.toggleLock();
    else if (this.lock.watts !== null && e.key === 'ArrowUp') this.lock.change(LOCK_STEP);
    else if (this.lock.watts !== null && e.key === 'ArrowDown') this.lock.change(-LOCK_STEP);
    else if (this.o.demo && e.key === 'ArrowUp') this.demoPower = Math.min(800, this.demoPower + 10);
    else if (this.o.demo && e.key === 'ArrowDown') this.demoPower = Math.max(0, this.demoPower - 10);
    else return false;
    return true;
  }

  /** A paired phone asks for something. It only offers what `remoteState` lists. */
  remote(c: RemoteCommand): void {
    if (this.ended || !this.remoteState().can.includes(c)) return;
    if (c === 'end') this.end();
    else this.press({ repeat: false, ctrlKey: false, key: {
      pause: 'Escape', resume: 'Escape', harder: 'ArrowUp', easier: 'ArrowDown', skip: 'n', minute: 'm', hold: 't', lock: 'l', camera: 'c', photo: 'p', tuck: 'a', rejoin: 'g', turn: 'u', left: 'ArrowLeft', right: 'ArrowRight',
    }[c] });
  }

  remoteState(): RemoteState {
    const { session } = this.o;
    const run = session.workout;
    const change = !!run?.adjustable && !session.paused;
    const { watts } = this.lock;
    const junction = session.paused ? null : this.turnShown();
    const beside = junction && !junction.final ? { left: junction.ways[junction.picked - 1]?.name, right: junction.ways[junction.picked + 1]?.name } : null;
    const can: [RemoteCommand, boolean][] = [
      ['resume', session.paused], ['pause', !session.paused], ['left', !!beside?.left], ['right', !!beside?.right],
      ['easier', change || (!session.paused && !this.inWorkout && (watts !== null || this.o.demo))],
      ['harder', change || (!session.paused && !this.inWorkout && (watts !== null || this.o.demo))],
      ['skip', change], ['minute', change], ['hold', change], ['lock', !session.paused && !this.inWorkout],
      ['camera', true], ['photo', !session.paused], ['tuck', !session.paused && this.world.canTuck], ['rejoin', !session.paused && !!session.pace], ['turn', !session.paused && !session.racing], ['end', true],
    ];
    return {
      paused: session.paused, ...(beside && { junction: beside }), can: can.filter(([, now]) => now).map(([c]) => c),
      watts: String(Math.round(session.running ? session.power3s : session.input.power)),
      heart: session.input.hr ? String(Math.round(session.input.hr)) : '--', cadence: String(Math.round(session.input.cadence)),
      speed: `${fmt.speed(session.speed)} ${fmt.speedUnit()}`, grade: fmt.pct(session.grade),
      left: session.workout?.left != null ? fmt.time(Math.ceil(session.workout.left)) : session.crossed ? 'finished' : fmt.distU(this.toGo()), time: fmt.time(session.time),
      goal: run && !run.done ? {
        title: run.block.label, value: run.target === null ? 'Free' : `${run.target} W`,
        detail: `${fmt.time(Math.ceil(run.remaining))} left${run.adjustable ? `, at ${Math.round(run.scale * 100)}%` : ''}${run.next ? `. Next: ${run.next.label}` : '. Last step'}`,
      } : this.planned && watts === null ? { title: 'Pacing plan', value: `${this.o.plan!.target(session.distance)} W`, detail: this.reminded && session.time < this.reminded.until ? this.reminded.text : 'Aim for this' } : watts !== null ? { title: 'Holding your power', value: `${watts} W`, detail: 'The hills are left out' } : null,
      holding: this.inWorkout ? !!run?.hold : watts !== null, tucked: this.world.tuck,
    };
  }

  private async takePhoto(): Promise<void> {
    try {
      const photo = this.world.photo(this.o.session);
      const flash = h('div', { class: 'flash' });
      this.el.append(flash);
      setTimeout(() => flash.remove(), 400);
      await window.api.savePhoto(new Uint8Array(await (await photo).arrayBuffer()), this.o.course.file.name);
      this.toast('Photo saved in your Pictures folder, under Cycling Trainer');
    } catch {
      this.toast('The photo could not be saved. Check that your disk has free space.');
    }
  }

  private turnAround(): void {
    const { session } = this.o;
    const raced = !!session.ghost;
    if (session.turnAround()) this.toast(session.trail ? 'Turning back' : `${session.dir > 0 ? 'Riding the route again' : 'Riding back towards the start'}${raced ? '. Your past ride went on without you' : ''}`);
    else if (!session.paused) this.toast(session.racing ? 'You cannot turn around in a race' : session.trail ? 'You cannot turn around so close to a junction' : 'You cannot turn around just here');
  }

  private toggleTuck(): void {
    this.tuckButton.blur(); // so Space and Enter do not press it again
    if (!this.world.canTuck) {
      this.toast('This bike has no aero bars. Choose a triathlon or time trial bike in Settings.');
      return;
    }
    this.world.tuck = !this.world.tuck;
    this.tuckButton.textContent = this.world.tuck ? 'Sit up (A)' : 'Get on the aero bars (A)';
  }

  private togglePause(): void {
    const { session } = this.o;
    session.paused = !session.paused;
    this.drawnAt = 0;
    this.pauseMenu.hidden = !session.paused;
    this.endTest.hidden = !session.workout?.inRamp;
    this.feel.hidden = this.o.demo || this.inWorkout;
    this.keys.replaceChildren(...this.keyList().map(([k, what]) => h('li', {}, h('b', {}, k), ` ${what}`)));
    if (session.paused) { this.voice.stop(); this.pauseMenu.querySelector('button')?.focus(); }
  }

  private set(key: string, value: string): void {
    const el = this.text.get(key)!;
    if (el.textContent !== value) el.textContent = value;
  }

  private drawHud(): void {
    const { session, course, devices, demo } = this.o;
    const { distance } = session;
    this.set('power', String(Math.round(session.running ? session.power3s : session.input.power)));
    this.set('hr', session.input.hr ? String(Math.round(session.input.hr)) : '--');
    this.set('cadence', String(Math.round(session.input.cadence)));
    this.set('speed', fmt.speed(session.speed));
    this.set('avgSpeed', fmt.speed(session.avgSpeed));
    this.set('kj', Math.round(session.kilojoules).toLocaleString());
    this.set('avgPower', String(Math.round(session.avgPower)));
    const { ftp, riderKg } = this.o.settings;
    const watts = session.running ? session.power3s : session.input.power;
    this.set('wkg', (watts / riderKg).toFixed(1));
    this.set('zone', zoneName(watts / ftp));
    this.text.get('zone')!.style.borderColor = effortColor(watts / ftp);
    if (this.effort.isConnected) drawEffort(this.effort, session.samples.t, session.samples.power, ftp, session.time, 300);
    if (this.heartGraph.isConnected) this.heartGraph.classList.toggle('empty', !drawHeart(this.heartGraph, session.samples.t, session.samples.hr, session.time, 300));
    this.set('grade', fmt.pct(session.grade));
    this.text.get('grade')!.style.color = gradeColor(session.grade);
    this.set('dist', fmt.dist(session.ridden, 2));
    // In a workout the time left says more than the distance to a finish the rider will not reach.
    const workoutLeft = session.workout?.left ?? null;
    this.set('left', workoutLeft === null ? fmt.dist(session.crossed ? session.ridden - session.crossed.ridden : this.toGo()) : fmt.time(Math.ceil(workoutLeft)));
    const leftLabel = this.text.get('left')!.nextElementSibling;
    if (leftLabel) leftLabel.textContent = workoutLeft !== null ? 'workout left' : `${fmt.distUnit()} ${session.crossed ? 'extra' : session.trail ? 'to junction' : 'to go'}`;
    this.set('time', fmt.time(session.time));
    this.set('ascent', fmt.height(session.ascent));

    const lap = Math.floor(Math.min(distance, session.finish - 0.01) / course.lapLength);
    const { segments } = session.timer;
    let a: ReturnType<typeof drawProfile>;
    if (session.dir > 0) {
      const from = Math.max(0, Math.min(distance - 250, session.finish - AHEAD));
      a = drawProfile(this.aheadProfile, course, from, Math.min(session.finish, from + AHEAD), { segments, minSpan: 90 });
    } else {
      // The road as it comes on the way back, on a scale where your place stays `distance`.
      const from = Math.max(distance - 250, 2 * distance - session.finish);
      a = drawProfile(this.aheadProfile, { lapLength: course.lapLength, elevation: (d) => course.elevation(2 * distance - d) },
        from, Math.min(2 * distance, from + AHEAD), { minSpan: 90 });
    }
    dot(this.aheadProfile.getContext('2d')!, a(distance), 5, '#ffc22e');
    if (session.trail) {
      drawTicks(this.aheadProfile, a, session.trail.junctions(distance, distance + AHEAD - 250));
      const project = drawRoads(this.map, session.trail, distance);
      dot(this.map.getContext('2d')!, project(course.centre(distance)), 5, '#ffc22e');
    } else this.drawCourse(lap, segments, distance);
    this.drawTurn();

    this.drawSegment(distance);
    this.drawPace(distance);
    this.drawPlan(distance);
    this.drawRace(distance);
    this.drawNearby(distance, session.ghost?.distanceAt(session.time));
    this.drawWorkoutCard();
    this.drawLock();

    const lost = !demo && !!session.input.lost;
    const message = session.paused ? '' : lost ? devices.trouble : session.waiting ? 'Start pedalling' : '';
    this.banner.hidden = !message;
    this.banner.textContent = message;
    this.watchHeart();
    this.hints.hidden = session.time - this.startedAt > HINTS_FOR;
    if (!this.hints.hidden) this.hints.textContent = this.keyList().map((k) => k.join(' ')).join('   ');
    this.hintBar.hidden = this.hints.hidden && this.rate.hidden;
  }

  /** The whole lap or the chosen part of it, and the map of the course. */
  private drawCourse(lap: number, segments: Segment[], distance: number): void {
    const { session, course } = this.o;
    // A chosen part of the course fills the picture for as long as you are on it.
    const part = session.line - session.start < course.lapLength - 1 && !session.crossed && distance >= session.start;
    const b = drawProfile(this.lapProfile, course, part ? session.start : lap * course.lapLength, part ? session.line : (lap + 1) * course.lapLength, { segments });
    dot(this.lapProfile.getContext('2d')!, b(distance), 5, '#ffc22e');

    const project = drawMap(this.map, course, 'rgba(255,255,255,.85)');
    const g = this.map.getContext('2d')!;
    const mark = (d: number, r: number, c: string) => { const p = course.centre(d); dot(g, project(p.x, p.y), r, c); };
    const ghostD = session.ghost?.distanceAt(session.time);
    if (ghostD !== undefined) mark(ghostD, 4, '#8fe9ff');
    mark(distance, 5, '#ffc22e');
  }

  /** Metres to the finish, or to the next junction on roads without one. */
  private toGo(): number {
    const { session } = this.o;
    return session.trail ? session.junction?.distance ?? 0 : session.left;
  }

  /** The junction to show now, if one is near or the rider asked for it. */
  private turnShown(): RideSession['junction'] {
    const { junction, speed } = this.o.session;
    const near = junction && junction.distance < Math.max(JUNCTION_SEEN.metres, JUNCTION_SEEN.seconds * speed);
    return near || performance.now() < this.peekUntil ? junction : null;
  }

  /** Take the way left or right of the chosen one. */
  private steer(by: number): void {
    const { junction } = this.o.session;
    if (!junction) return;
    this.peekUntil = performance.now() + PEEK;
    this.pickWay(junction.picked + by);
  }

  private pickWay(way: number): void {
    this.o.session.choose(way);
    this.drawTurn();
  }

  private drawTurn(): void {
    const { session } = this.o;
    const junction = this.turnShown();
    this.turnCard.hidden = !junction;
    if (!junction) { this.turnKey = ''; return; }
    const { ways, picked, final } = junction;
    const going = { left: 'Turning left', straight: 'Going straight on', right: 'Turning right' }[ways[picked].side];
    this.turnText.textContent = final ? `${going} onto ${ways[picked].name}` : `Junction in ${fmt.near(junction.distance)}. Choose with ← →`;
    // Replaced only when something changes, so a click is not lost.
    const key = JSON.stringify([ways.map((w) => [w.edge, w.dir]), picked, final]);
    if (key === this.turnKey) return;
    if (!this.turnKey && !session.paused) this.chime(false);
    this.turnKey = key;
    this.turnCard.classList.toggle('final', final);
    this.turnWays.replaceChildren(...ways.map((w, i) => h('button', { class: i === picked ? 'way on' : 'way', disabled: final && i !== picked, 'aria-pressed': i === picked, onClick: () => this.pickWay(i) },
      arrow(w), h('strong', {}, w.name), w.towards ? h('span', { class: 'towards' }, `towards ${w.towards}`) : null, h('span', {}, `${w.deadEnd ? 'Dead end after' : 'Next junction:'} ${fmt.distU(w.length)}`), h('span', {}, `${fmt.height(w.climb)} up`))));
  }

  private heart: Link | null = null;
  /** Say once when the heart rate goes quiet, and once when it is back. */
  private watchHeart(): void {
    const now = this.o.devices.link.heartRate;
    if (this.o.demo || now === this.heart) return;
    if (now === 'lost' && this.heart === 'live') this.toast('No heartbeat from your monitor. Looking for it…');
    else if (now === 'live' && this.heart === 'lost') this.toast('Heart rate is back.');
    if (now === 'live' || now === 'lost') this.heart = now;
  }

  private targetClass(average: number | null, asked: number | null): string {
    if (average === null || asked === null) return '';
    return onTarget(average, asked);
  }

  private drawWorkoutCard(): void {
    const run = this.o.session.workout;
    if (!run) return;
    this.workoutKeys.hidden = !run.adjustable;
    this.intensity.textContent = `${Math.round(run.scale * 100)}%`;
    this.holdButton.textContent = run.hold ? 'Hold: on' : 'Hold: off';
    if (run.done) {
      this.workoutText.replaceChildren(h('strong', {}, 'Workout complete'), h('span', {}, 'Esc to end and save'));
      this.workoutChart.hidden = true;
      return;
    }
    const { block, next, target } = run;
    const ask = (b: typeof block) => (b.from === null ? 'your own effort' : b.from === b.to ? `${b.from} W` : `${b.from} to ${b.to} W`);
    this.workoutText.replaceChildren(
      h('strong', {}, block.label),
      h('div', { class: 'now' }, h('b', {}, target === null ? 'Free' : `${target} W`), h('b', {}, fmt.time(Math.ceil(run.remaining)))),
      h('div', { class: 'average' }, h('span', {}, 'Average this step'),
        h('b', { class: this.targetClass(run.average, run.askedAverage) }, run.average === null ? '--' : `${Math.round(run.average)} W`)),
      ...(run.previous ? [h('div', { class: 'average last' }, h('span', {}, `Last: ${run.previous.label}`), h('span', {}, `${Math.round(run.previous.average)} W`))] : []),
      h('span', {}, run.holding ? 'Pedal to carry on' : run.inRamp ? 'Stop pedalling or press E when you cannot go on'
        : next ? `Next: ${next.label}, ${ask(next)}` : 'Last step'));
    // A ramp test has no set end, so show it only a little further than expected.
    const until = run.inRamp || run.blocks.some((b) => b.ramp && b.start > run.time)
      ? Math.max(run.time + 120, lengthOf(previewBlocks(run.workout, run.ftp))) : Infinity;
    drawWorkout(this.workoutChart, run.blocks.filter((b) => b.start < until), run.ftp, run.time);
  }

  private drawSegment(distance: number): void {
    const { session, course, times } = this.o;
    const { active } = session.timer;
    const next = active || session.dir < 0 ? null : session.timer.next(distance, session.finish);
    const show = active || (next && next.distance < 1000);
    this.segmentCard.hidden = !show;
    if (!show) return;
    const segment = active ? active.segment : next!.segment;
    const top = (times.get(segment.id) ?? []).slice(0, 3);
    const togo = active ? active.lap * course.lapLength + segment.end - distance : next!.distance;
    this.segmentCard.className = `segment-card ${segment.kind}`;
    this.segmentCard.replaceChildren(
      h('strong', {}, segment.name),
      h('span', {}, `${fmt.distU(segment.end - segment.start)} at ${fmt.pct(segment.avgGrade)}`),
      h('b', {}, active ? fmt.time(session.time - active.startedAt) : `in ${fmt.near(togo)}`),
      h('span', {}, active ? `${fmt.near(togo)} to go` : ''),
      top.length ? h('ol', { class: 'top-times', 'aria-label': 'Your fastest times' },
        ...top.map((t, i) => h('li', {}, `${fmt.place(i + 1)} `, h('b', {}, fmt.time(t))))) : '');
  }

  /** The plan holds until the finish, or until you turn around. */
  private get planned(): boolean { return !!this.o.plan && !this.o.session.crossed && this.o.session.dir > 0; }

  private drawPlan(distance: number): void {
    this.planCard.hidden = !this.planned;
    if (!this.planned) return;
    const { session } = this.o;
    const plan = this.o.plan!;
    const lead = plan.timeAt(distance) - session.time;
    const next = plan.next(distance);
    const target = plan.target(distance);
    this.planCard.replaceChildren(h('div', { class: 'workout-text' },
      h('strong', {}, 'Pacing plan'),
      h('div', { class: 'now' }, h('b', {}, `${target} W`), h('b', { class: lead < -5 ? '' : 'good' }, `${lead >= 0 ? '+' : '−'}${fmt.time(Math.abs(lead))}`)),
      h('span', {}, `${fmt.time(Math.abs(lead))} ${lead >= 0 ? 'ahead of' : 'behind'} the plan. Finish in about ${fmt.time(plan.seconds - lead)}`),
      next && next.distance < 3000 ? h('span', {}, `${next.watts} W in ${fmt.near(next.distance)}`) : '', this.fuelLine() ?? ''));
  }

  private drawRace(distance: number): void {
    const { session } = this.o;
    const { race } = session;
    if (!race) return;
    const of = race.bots.length + 1;
    const ahead = race.bots.filter((b) => !b.finished && b.d > distance).sort((p, q) => p.d - q.d).at(0);
    const style = ahead && race.o.entries && rivalOf(ahead.name)?.style.name.toLowerCase();
    for (const b of race.attacks.splice(0)) if (session.racing && Math.abs(b.d - distance) < ATTACK_SEEN) {
      this.toast(`${b.name} attacks`);
      this.voice.say({ kind: 'race', text: `${b.name} attacks.` });
    }
    this.raceCard.replaceChildren(h('strong', {}, `Race: ${fmt.place(session.place!)} of ${of}`),
      h('span', {}, session.crossed ? 'You have finished' : ahead ? `${ahead.name}${style ? `, ${style},` : ''} ${fmt.near(ahead.d - distance)} ahead` : session.place === 1 ? 'You are in the lead' : 'Everyone ahead of you has finished'));
  }

  private drawPace(distance: number): void {
    const { pace } = this.o.session;
    if (!pace) return;
    const state = pace.state(distance);
    if (state === 'slipping' && this.paceState === 'with') {
      this.toast('You are dropping off the group');
      this.voice.say({ kind: 'race', text: 'You are dropping off the group.' });
    }
    this.paceState = state;
    const gap = fmt.near(Math.abs(pace.gap(distance)));
    this.paceCard.className = `pace-card ${state}`;
    this.paceCard.replaceChildren(
      h('strong', {}, `Pace group: ${pace.wkg.toFixed(1)} W/kg, ${Math.round(pace.watts)} W`),
      h('span', {}, { with: 'You are with them', ahead: 'You are ahead of them', slipping: `${gap} behind, push to get back`, dropped: `${gap} behind. G brings them back` }[state]));
  }

  private drawNearby(distance: number, ghostD?: number): void {
    const { session } = this.o;
    const rows: { name: string; gap: number; cls: string; extra: string }[] = [
      { name: 'You', gap: 0, cls: 'me', extra: session.drafting ? 'drafting' : '' },
      ...session.bots.bots.filter((b) => !b.on && b.dir === session.dir).map((b) => ({
        name: b.name, gap: (b.d - distance) * b.dir, cls: '', extra: `${(b.power / b.body.riderKg).toFixed(1)} W/kg`,
      })),
    ];
    const near = rows.sort((p, q) => Math.abs(p.gap) - Math.abs(q.gap)).slice(0, 6).sort((p, q) => q.gap - p.gap);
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

  /** Stop riding and hand the ride over to be saved. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.o.devices.setLoad({ grade: 0 });
    const picture = this.frameLog.record(this.world.screen);
    const ride = { ...this.o.session.toRide(), ...(picture && { picture }) };
    cancelAnimationFrame(this.raf);
    clearInterval(this.background);
    clearInterval(this.forPhones);
    window.api.remoteShow(null);
    window.removeEventListener('keydown', this.key);
    this.voice.stop();
    this.sound.close();
    this.world.dispose();
    this.el.remove();
    this.o.onDone(ride);
  }

  /** For automated checks: freeze the clock, then draw one frame on request. */
  hold(): void { cancelAnimationFrame(this.raf); clearInterval(this.background); }
  drawOnce(view?: World['view']): void {
    if (view) this.world.view = view;
    this.world.preload(this.o.session);
    this.world.render(this.o.session, 1);
    this.drawHud();
  }
}

/** Points the way a road leaves the junction, with the road you come from at the bottom. */
function arrow(w: Way): HTMLElement {
  return h('i', { class: 'way-arrow', style: `transform: rotate(${Math.round((-w.angle * 180) / Math.PI)}deg)`, 'aria-label': { left: 'Left', straight: 'Straight on', right: 'Right' }[w.side] }, '↑');
}
