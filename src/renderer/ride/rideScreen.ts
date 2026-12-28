import type { Settings } from '../../shared/api';
import { Announcer, type Cue } from '../../shared/cues';
import { FrameLog } from '../../shared/frames';
import { LOCK_STEP } from '../../shared/powerHold';
import type { RemoteCommand, RemoteState } from '../../shared/remote';
import { placeOf } from '../../shared/rides';
import type { RideSession, RiderInput } from '../../shared/session';
import type { Heard } from '../../shared/sounds';
import { pickSeason } from '../../shared/timeOfYear';
import { pickWeather } from '../../shared/weather';
import type { RunEvent } from '../../shared/workout';
import type { Link } from '../devices';
import { fmt, h } from '../ui/dom';
import { RideSound } from '../ui/sound';
import { Voice } from '../ui/voice';
import { ownLook } from '../world/riders';
import { LANE } from '../world/shown';
import { World } from '../world/world';
import { Backup } from './backup';
import { CompanyCards } from './companyCards';
import { DemoRider } from './demoRider';
import { phoneState } from './forPhone';
import { actionFor, keyHints, type KeyState, type Press, type RideAction } from './keys';
import { Numbers } from './numbers';
import { PauseMenu } from './pauseMenu';
import { PlanCard } from './planCard';
import { type Feedback, type RideScreenOptions, RideState } from './rideState';
import { RoadAhead } from './roadAhead';
import { SegmentCard } from './segmentCard';
import { TurnCard } from './turnCard';
import { WorkoutCard } from './workoutCard';

const MAX_STEP = 0.1;
const HINTS_FOR = 40; // seconds of riding before the list of keys goes away
const TOAST_FOR = 7000; // ms
/**
 * Shortest time between drawn frames, ms. A 60 Hz screen draws every frame; a 144 Hz one every second frame, so the
 * graphics card can rest.
 */
const FRAME_GAP = 13;
/** The same while paused, when nothing moves. */
const PAUSED_GAP = 500;

/** The key that does what a phone asks for. */
const PHONE_KEYS: Record<Exclude<RemoteCommand, 'end'>, string> = {
  pause: 'Escape', resume: 'Escape', harder: 'ArrowUp', easier: 'ArrowDown', skip: 'n', minute: 'm', hold: 't', lock: 'l',
  camera: 'c', photo: 'p', tuck: 'a', rejoin: 'g', turn: 'u', left: 'ArrowLeft', right: 'ArrowRight',
};

/** The ride itself: moves the session along, draws the world and keeps the display current. */
export class RideScreen implements Feedback {
  readonly el: HTMLElement;
  private readonly world: World;
  private readonly state: RideState;
  private readonly backup: Backup;
  private readonly demo: DemoRider;
  private readonly sound: RideSound;
  private readonly voice: Voice;
  private readonly announcer: Announcer;

  private readonly numbers: Numbers;
  private readonly road: RoadAhead;
  private readonly workoutCard: WorkoutCard;
  private readonly planCard: PlanCard;
  private readonly turnCard: TurnCard;
  private readonly segmentCard: SegmentCard;
  private readonly company: CompanyCards;
  private readonly lockCard = h('div', { class: 'workout-card', hidden: true });
  private readonly finishCard = h('div', { class: 'workout-card', hidden: true });
  private readonly pauseMenu: PauseMenu;
  private readonly toasts = h('div', { class: 'toasts', role: 'status' });
  private readonly banner = h('div', { class: 'banner', role: 'status', hidden: true });
  private readonly rate = h('span', { hidden: true });
  private readonly hints = h('span', {});
  private readonly hintBar = h('div', { class: 'hints' }, this.hints, this.rate);
  private readonly tuckButton = h('button', { hidden: true, onClick: () => this.toggleTuck() }, 'Get on the aero bars (A)');

  private last = performance.now();
  private raf = 0;
  private drawnAt = 0;
  private hudAt = 0;
  private gradeAt = 0;
  /** When recent frames were drawn, for the frame rate display. */
  private frames: number[] = [];
  private readonly frameLog = new FrameLog();
  private wasPaused = true;
  private background: ReturnType<typeof setInterval> | undefined;
  private readonly forPhones = setInterval(() => window.api.remoteShow(this.remoteState()), 500);
  private readonly startedAt: number;
  private heart: Link | null = null;
  private ended = false;

  constructor(private readonly o: RideScreenOptions) {
    const { course, scenery, session, settings } = o;
    this.startedAt = session.time;
    this.state = new RideState(o);
    this.backup = new Backup(session, (text) => this.toast(text));
    this.demo = new DemoRider(o, this.state);
    this.numbers = new Numbers(o, this.state);
    this.road = new RoadAhead(session, course);
    this.workoutCard = new WorkoutCard(session, this, (e) => this.onWorkout(e));
    this.planCard = new PlanCard(o, this.state, this);
    this.turnCard = new TurnCard(session, this);
    this.segmentCard = new SegmentCard(session, course, o.times);
    this.company = new CompanyCards(session, this);
    this.pauseMenu = new PauseMenu({
      settings, resume: () => this.togglePause(), end: () => this.end(), change: (patch) => this.change(patch),
      endTest: () => { this.togglePause(); this.finishRamp(); },
    });
    const host = h('div', { class: 'world' });
    this.el = this.layout(host);
    this.el.style.visibility = 'hidden'; // until there is something to see
    document.body.append(this.el);
    this.world = new World(scenery, session, host, o.assets, {
      mine: ownLook(settings), detail: settings.graphics,
      weather: pickWeather(settings.weather), season: pickSeason(settings.timeOfYear, scenery.file.points[0][1]),
    });
    const { weather, birds } = this.world.heard;
    this.sound = new RideSound(new AudioContext(), settings.volumes, weather, settings.loudness, birds);
    this.voice = new Voice(settings.voice, settings.loudness, (talking) => { this.sound.talking = talking; });
    this.announcer = new Announcer(session, settings.units === 'imperial');
    this.tuckButton.hidden = !this.world.canTuck;
  }

  private layout(host: HTMLElement): HTMLElement {
    const { session } = this.o;
    const pause = () => { if (!session.paused) this.togglePause(); };
    return h('section', { class: 'ride' }, host,
      h('div', { class: 'left-column' },
        this.numbers.left, session.workout ? this.workoutCard.el : null, this.lockCard, this.planCard.el, this.finishCard),
      this.numbers.top,
      h('div', { class: 'centre-cards' }, this.segmentCard.el, this.turnCard.el),
      h('div', { class: 'hud-right' }, this.road.map, ...this.company.el),
      h('div', { class: 'hud-bottom' }, this.road.ahead, session.trail ? null : this.road.lap),
      this.toasts, this.banner,
      h('div', { class: 'above-profile' }, this.hintBar,
        h('div', { class: 'ride-buttons' }, this.tuckButton, h('button', { class: 'pause-button', onClick: pause }, 'Pause (Esc)'))),
      this.pauseMenu.el);
  }

  /** Builds the start of the course, then shows it and sets off. */
  async start(): Promise<void> {
    await this.world.open(this.o.session);
    this.el.style.visibility = '';
    window.addEventListener('keydown', this.key);
    this.backup.begin();
    this.background = setInterval(() => {
      // Keeps the ride moving when the window is minimised and drawing stops.
      if (performance.now() - this.last > 300) this.advance();
    }, 250);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ---------- the clock ---------- */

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

  private advance(): number {
    const now = performance.now();
    const dt = Math.min(2, (now - this.last) / 1000); // a sleeping PC is not a ride
    this.last = now;
    if (this.ended) return 0;
    this.step(dt, this.o.demo ? this.demo.read() : this.o.devices.read());
    if (!this.ended) this.sound.update(heard(this.o.session), dt);
    return dt;
  }

  /** Split from the clock so tests can ride quickly. */
  step(seconds: number, input: RiderInput): void {
    const { session } = this.o;
    for (let left = seconds; left > 1e-6; left -= MAX_STEP) {
      const effort = session.tick(Math.min(MAX_STEP, left), input);
      if (effort) this.celebrate(effort.segmentId, effort.seconds);
      for (const e of session.workoutEvents.splice(0)) this.onWorkout(e);
      this.planCard.tick();
    }
    this.say(...this.announcer.update());
    this.state.lock.tick(seconds, input);
    if (performance.now() - this.gradeAt > 400) {
      this.gradeAt = performance.now();
      const command = session.paused ? null : session.workout?.command ?? this.state.lock.command;
      this.o.devices.setLoad(command ?? session.road(this.o.settings.trainerFeel));
    }
    this.backup.tick();
    if (session.crossed && this.finishCard.hidden) this.atFinish(session.crossed.time);
    if (session.finished) this.end();
  }

  /* ---------- what happens on the way ---------- */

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

  private celebrate(id: string, seconds: number): void {
    const segment = this.o.session.timer.segments.find((s) => s.id === id)!;
    const earlier = this.o.times.get(id) ?? [];
    const best: number | undefined = earlier[0];
    const isBest = best === undefined || seconds < best;
    this.say(...this.announcer.effort(segment, seconds, best));
    this.o.times.set(id, [...earlier, seconds].sort((a, b) => a - b));
    this.toast(`${segment.name}: ${fmt.time(seconds)}, ${effortText(seconds, earlier)}`, isBest);
    this.chime(isBest);
  }

  private onWorkout(e: RunEvent): void {
    this.say(...this.announcer.event(e));
    if (e.type === 'block') this.chime(false);
    else if (e.type === 'done') {
      this.toast('Workout complete. Keep riding if you like, or press Esc to end and save.', true);
      this.chime(true);
    } else if (this.o.demo) this.toast(`This try-out came to an FTP of ${e.ftp} W. Yours has not been changed.`, true);
    else {
      const before = this.o.session.workout!.ftp;
      this.o.settings.ftp = e.ftp;
      this.o.onSettings({ ftp: e.ftp }).then(
        () => this.toast(`Your FTP is now ${e.ftp} W. It was ${before} W.`, true),
        () => this.toast(`Your FTP came to ${e.ftp} W, but it could not be saved. Set it under Workouts.`),
      );
    }
  }

  private finishRamp(): void {
    for (const e of this.o.session.workout?.endRamp() ?? []) this.onWorkout(e);
  }

  /** Say once when the heart rate goes quiet, and once when it is back. */
  private watchHeart(): void {
    const now = this.o.devices.link.heartRate;
    if (this.o.demo || now === this.heart) return;
    if (now === 'lost' && this.heart === 'live') this.toast('No heartbeat from your monitor. Looking for it…');
    else if (now === 'live' && this.heart === 'lost') this.toast('Heart rate is back.');
    if (now === 'live' || now === 'lost') this.heart = now;
  }

  toast(text: string, gold = false): void {
    const t = h('div', { class: gold ? 'toast gold' : 'toast' }, text);
    this.toasts.append(t);
    setTimeout(() => t.remove(), TOAST_FOR);
  }

  say(...cues: Cue[]): void { for (const c of cues) this.voice.say(c); }

  chime(good: boolean): void { if (this.o.settings.sound) this.sound.chime(good); }

  /* ---------- what the rider asks for ---------- */

  /** Use a setting from now on, and keep it for later rides. */
  private change(patch: Partial<Settings>): void {
    Object.assign(this.o.settings, patch);
    if (patch.loudness !== undefined) this.sound.loudness = this.voice.loudness = patch.loudness;
    if (patch.voice) this.voice.settings = patch.voice;
    this.o.onSettings(patch).catch(() => this.toast('That could not be saved, so it lasts only for this ride.'));
  }

  private get keyState(): KeyState {
    const { demo, session } = this.o;
    const { workout } = session;
    return {
      demo, paused: session.paused, racing: session.racing, inWorkout: this.state.inWorkout,
      adjustable: !!workout?.adjustable, inRamp: !!workout?.inRamp, pace: !!session.pace, trail: !!session.trail,
      canTuck: this.world.canTuck, locked: this.state.lock.watts !== null,
    };
  }

  private key = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' && e.target instanceof HTMLInputElement) return; // a slider in the pause menu
    if (this.press(e)) e.preventDefault();
  };

  /** Do what a key stands for. True when it means something. */
  private press(e: Press): boolean {
    this.drawnAt = 0; // show what it did at once, also while paused
    const action = actionFor(e, this.keyState);
    if (action && action !== 'held') this.actions[action]();
    return action !== null;
  }

  private readonly actions: Record<RideAction, () => void> = {
    pause: () => this.togglePause(),
    harder: () => this.workoutCard.change('harder'),
    easier: () => this.workoutCard.change('easier'),
    minute: () => this.workoutCard.change('minute'),
    skip: () => this.workoutCard.change('skip'),
    hold: () => this.workoutCard.change('hold'),
    tuck: () => this.toggleTuck(),
    camera: () => this.world.nextView(),
    photo: () => void this.takePhoto(),
    endTest: () => this.finishRamp(),
    rejoin: () => { const { dir, distance, pace, speed } = this.o.session; pace?.rejoin(distance, speed, dir); },
    turn: () => this.turnAround(),
    left: () => this.turnCard.steer(-1),
    right: () => this.turnCard.steer(1),
    bare: () => { this.el.classList.toggle('bare'); },
    rate: () => { this.rate.hidden = !this.rate.hidden; },
    lock: () => { this.state.lock.toggle(this.o.session.power3s, this.o.settings.ftp * 0.7); this.drawLock(); },
    lockUp: () => this.state.lock.change(LOCK_STEP),
    lockDown: () => this.state.lock.change(-LOCK_STEP),
    demoUp: () => this.demo.change(1),
    demoDown: () => this.demo.change(-1),
  };

  /** A paired phone asks for something. It only offers what `remoteState` lists. */
  remote(c: RemoteCommand): void {
    if (this.ended || !this.remoteState().can.includes(c)) return;
    if (c === 'end') this.end();
    else this.press({ repeat: false, ctrlKey: false, key: PHONE_KEYS[c] });
  }

  remoteState(): RemoteState {
    return phoneState({
      session: this.o.session, plan: this.o.plan, demo: this.o.demo, state: this.state,
      junction: this.turnCard.junction, reminder: this.planCard.reminder, canTuck: this.world.canTuck, tucked: this.world.tuck,
    });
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
    const raced = session.ghost ? '. Your past ride went on without you' : '';
    if (!session.turnAround()) {
      const why = session.racing ? 'in a race' : session.trail ? 'so close to a junction' : 'just here';
      if (!session.paused) this.toast(`You cannot turn around ${why}`);
    } else if (session.trail) this.toast('Turning back');
    else this.toast(`${session.dir > 0 ? 'Riding the route again' : 'Riding back towards the start'}${raced}`);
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
    const { demo, session } = this.o;
    session.paused = !session.paused;
    this.drawnAt = 0;
    if (!session.paused) {
      this.pauseMenu.hide();
      return;
    }
    this.voice.stop();
    this.pauseMenu.show({ inRamp: !!session.workout?.inRamp, hills: !demo && !this.state.inWorkout, keys: keyHints(this.keyState) });
  }

  /* ---------- the display ---------- */

  private drawHud(): void {
    this.numbers.draw();
    this.road.draw();
    this.turnCard.draw();
    this.segmentCard.draw();
    this.planCard.draw();
    this.company.draw();
    this.workoutCard.draw();
    this.drawLock();
    this.drawBanner();
    this.watchHeart();
    this.hints.hidden = this.o.session.time - this.startedAt > HINTS_FOR;
    if (!this.hints.hidden) this.hints.textContent = keyHints(this.keyState).map((k) => k.join(' ')).join('   ');
    this.hintBar.hidden = this.hints.hidden && this.rate.hidden;
  }

  private drawBanner(): void {
    const { demo, devices, session } = this.o;
    const lost = !demo && !!session.input.lost;
    const message = lost ? devices.trouble : session.waiting ? 'Start pedalling' : '';
    this.banner.hidden = session.paused || !message;
    this.banner.textContent = session.paused ? '' : message;
  }

  private drawLock(): void {
    const { watts } = this.state.lock;
    this.lockCard.hidden = watts === null;
    if (watts === null) return;
    this.lockCard.replaceChildren(h('div', { class: 'workout-text' },
      h('strong', {}, 'Holding your power'), h('div', { class: 'now' }, h('b', {}, `${watts} W`)),
      h('span', {}, `↑ ↓ change by ${LOCK_STEP} W`), h('span', {}, 'L goes back to the hills')));
  }

  /** Frames drawn in the last second, the longest wait between two of them, and the sharpness. */
  private showRate(now: number): void {
    this.frames = this.frames.filter((t) => t > now - 1000);
    if (this.rate.hidden) return;
    const { cardMs, detailStep, sharpness } = this.world;
    const longest = this.frames.reduce((most, t, i) => (i ? Math.max(most, t - this.frames[i - 1]) : 0), 0);
    this.rate.textContent = `${this.frames.length} fps, slowest frame ${Math.round(longest)} ms, sharpness ${Math.round(sharpness * 100)}%`
      + (cardMs ? `, graphics card ${cardMs.toFixed(1)} ms a frame, detail ${detailStep}` : '');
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

/** How a time compares with the earlier ones, fastest first. */
function effortText(seconds: number, earlier: number[]): string {
  const [best] = earlier;
  if (best === undefined) return 'first time on the board';
  if (seconds < best) return `new best by ${fmt.time(best - seconds)}`;
  return `${fmt.place(placeOf(seconds, earlier))} of ${earlier.length + 1}, ${fmt.time(seconds - best)} off your best`;
}

/** What there is to hear: your own bike, and the nearest rider going the same way. */
function heard(session: RideSession): Heard | null {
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
