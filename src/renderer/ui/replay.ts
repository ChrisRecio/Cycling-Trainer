import type { Settings } from '../../shared/api';
import type { Course } from '../../shared/course';
import { moments, Playback, RaceTracks, timeAt } from '../../shared/replay';
import { interpolate, ridden, type Ride } from '../../shared/rides';
import { asRidden } from '../../shared/roads';
import { pickSeason } from '../../shared/timeOfYear';
import { pickWeather } from '../../shared/weather';
import { CAMERAS, Cameras, type CameraChoice } from '../world/cameras';
import { loadWorld } from '../world/loading';
import { ownLook } from '../world/riders';
import { World } from '../world/world';
import { dot, drawProfile } from './charts';
import { CLIP, makeClip } from './clip';
import { fmt, h } from './dom';

const RATES = [0.5, 1, 2, 4, 8];
const LENGTHS = [10, 15, 30, 60]; // seconds
const FRAME_GAP = 13; // ms, as in the ride
const PAUSED_GAP = 500; // when nothing moves, the graphics card can rest
const SKIP = 10; // seconds

/** Plays a finished ride over whatever is on screen. Settles once it is showing. */
export async function openReplay(ride: Ride, scenery: Course, settings: Settings): Promise<Replay> {
  const wait = h('section', { class: 'replay loading', role: 'status' }, h('p', {}, 'Loading your ride…'));
  document.body.append(wait);
  try {
    const assets = await loadWorld(scenery);
    await new Promise((done) => { setTimeout(done, 50); }); // so the message shows before the world is built
    const replay = new Replay(ride, scenery, settings, assets);
    await replay.start();
    return replay;
  } finally { wait.remove(); }
}

export class Replay {
  readonly el: HTMLElement;
  readonly playback: Playback;
  readonly world: World;
  readonly cameras: Cameras;
  private readonly host = h('div', { class: 'world' });
  private readonly overlay = h('canvas', { class: 'numbers-over' });
  private readonly profile = h('canvas', { class: 'replay-profile', 'aria-hidden': 'true' });
  private readonly slider: HTMLInputElement;
  private readonly clock = h('output', {});
  private readonly playButton = h('button', { class: 'primary', onClick: () => this.toggle() }, 'Pause');
  private readonly cameraButtons = new Map<CameraChoice, HTMLButtonElement>();
  private readonly controls: HTMLElement;
  private readonly saving = h('div', { class: 'row', hidden: true });
  private readonly note = h('div', { class: 'row', role: 'status' });
  private readonly along: number[];
  private readonly resize = new ResizeObserver(() => this.drawBar());
  private playing = true;
  /** When the picture last changed for another reason than time passing. */
  private touched = 0;
  private rate = 1;
  private numbers = true;
  private clipLength = 15;
  private clip: { cancelled: boolean } | null = null;
  private closed = false;
  private readonly behind = document.getElementById('app')!;
  private raf = 0;
  private last = performance.now();
  private barAt = 0;

  constructor(readonly ride: Ride, scenery: Course, settings: Settings, assets: Awaited<ReturnType<typeof loadWorld>>) {
    const course = asRidden(scenery, ride);
    const { scene } = ride;
    const { riderKg, bikeKg, cda, crr } = settings;
    const field = ride.race ? RaceTracks.of(ride, course, scene?.body ?? { riderKg, bikeKg, cda, crr },
      scene?.drafting ?? settings.drafting) : null;
    this.playback = new Playback(ride, course, field);
    this.cameras = new Cameras(this.playback);
    this.along = ridden(ride.samples.d, ride.startDistance);
    const metres = this.along.at(-1)!;

    this.slider = h('input', {
      type: 'range', min: 0, max: Math.ceil(metres), step: 1, value: 0, 'aria-label': 'Place in the ride',
      onInput: () => this.showPlace(Number(this.slider.value)),
      onChange: () => this.seek(timeAt(ride, this.along, Number(this.slider.value))),
    });
    const jumps = moments(ride, this.playback.timer.segments, (v) => `${fmt.speed(v)} ${fmt.speedUnit()}`);
    const pick = (label: string, options: [number | string, string][], value: number | string, set: (v: string) => void) =>
      // so the same moment can be chosen again
      h('label', {}, label,
        h('select', { onChange: (e: Event) => { const s = e.target as HTMLSelectElement; set(s.value); if (options[0][0] === '') s.value = ''; s.blur(); } },
        ...options.map(([v, name]) => h('option', { value: v, selected: v === value }, name))));
    this.controls = h('div', { class: 'row' },
      this.playButton,
      h('div', { class: 'row cameras', role: 'group', 'aria-label': 'Camera' }, ...CAMERAS.map(({ id, name }) => {
        const b = h('button', { onClick: () => this.film(id) }, name);
        this.cameraButtons.set(id, b);
        return b;
      })),
      pick('Speed', RATES.map((r) => [r, r === 0.5 ? 'Slow motion' : `${r}×`]), 1, (v) => { this.rate = this.cameras.rate = Number(v); }),
      pick('Go to', [['', 'A moment…'], ...jumps.map((m, i): [number, string] => [i, `${m.name} (${fmt.time(m.time)})`])], '',
        (v) => { if (v) this.seek(jumps[Number(v)].time); }),
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: true,
        onChange: (e: Event) => { this.numbers = (e.target as HTMLInputElement).checked; (e.target as HTMLElement).blur(); } }), 'Numbers'),
      pick('Clip', LENGTHS.map((s) => [s, `Next ${s} seconds`]), this.clipLength, (v) => { this.clipLength = Number(v); }),
      h('button', { onClick: () => void this.saveClip() }, 'Save clip'),
      h('button', { onClick: () => this.close() }, 'Close'));
    this.el = h('section', { class: 'replay' },
      h('div', { class: 'picture' }, this.host, this.overlay),
      h('div', { class: 'replay-bar' }, h('div', { class: 'replay-line' }, h('div', {}, this.profile, this.slider), this.clock),
        this.controls, this.saving, this.note,
        ride.race && !field ? h('p', { class: 'small' },
          'The riders you raced cannot be shown, because this ride does not hold enough to place them exactly.') : null));
    // After a click the keys belong to the replay again, so Space does not press the same button.
    this.controls.addEventListener('click', (e) => { if (e.detail && e.target instanceof HTMLButtonElement) e.target.blur(); });
    this.el.style.visibility = 'hidden'; // until there is something to see
    document.body.append(this.el);
    this.world = new World(scenery, this.playback, this.host, assets, {
      mine: ownLook(settings), detail: settings.graphics,
      weather: scene?.weather ?? pickWeather(settings.weather),
      season: scene?.season ?? pickSeason(settings.timeOfYear, scenery.file.points[0][1], new Date(ride.startedAt)),
    });
    this.world.director = this.cameras;
    this.film('auto');
  }

  async start(): Promise<void> {
    await this.world.open(this.playback);
    this.el.style.visibility = '';
    window.addEventListener('keydown', this.key);
    this.behind.inert = true;
    this.resize.observe(this.profile);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now = performance.now()): void => {
    this.raf = requestAnimationFrame(this.frame);
    const still = !this.playing && now - this.touched > 1000;
    if (this.clip || now - this.last < (still ? PAUSED_GAP : FRAME_GAP)) return;
    const real = Math.min(0.25, (now - this.last) / 1000);
    this.last = now;
    this.advance(this.playing ? real * this.rate : 0, real);
  };

  /** Moves the ride on by `dt` seconds and draws it. */
  advance(dt: number, real = dt): void {
    if (dt) this.playback.seek(this.playback.time + dt);
    this.world.render(this.playback, dt, real);
    const { clientWidth: w, clientHeight: tall } = this.host;
    const k = window.devicePixelRatio;
    if (this.overlay.width !== Math.round(w * k) || this.overlay.height !== Math.round(tall * k)) Object.assign(this.overlay,
      { width: Math.round(w * k), height: Math.round(tall * k) });
    const g = this.overlay.getContext('2d')!;
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    if (this.numbers) this.drawNumbers(g);
    if (this.playing && this.playback.ended) this.toggle();
    if (performance.now() - this.barAt > 200) this.drawBar();
  }

  /** The same strip of numbers on screen and in clips, sized to the picture. */
  private drawNumbers(g: CanvasRenderingContext2D): void {
    const n = this.playback.numbers;
    const u = Math.min(g.canvas.height / 1080, g.canvas.width / 1500);
    const cells: [string, string, string][] = [
      [String(Math.round(n.power)), 'watts', '#ffc22e'], [n.hr ? String(Math.round(n.hr)) : '--', 'bpm', '#ff8f77'],
      [fmt.speed(n.speed), fmt.speedUnit(), '#edf3ea'], [fmt.pct(n.grade), 'gradient', '#edf3ea'],
        [fmt.time(this.playback.time), 'time', '#edf3ea'],
    ];
    const wide = 190 * u;
    const [x, y, tall] = [40 * u, g.canvas.height - 150 * u, 110 * u];
    g.fillStyle = 'rgb(16 32 29 / .8)';
    g.beginPath();
    g.roundRect(x, y, cells.length * wide + 20 * u, tall, 12 * u);
    g.fill();
    cells.forEach(([value, name, color], i) => {
      const left = x + 28 * u + i * wide;
      g.fillStyle = color;
      g.font = `700 ${50 * u}px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif`;
      g.fillText(value, left, y + 58 * u);
      g.fillStyle = '#a9bfb3';
      g.font = `400 ${23 * u}px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif`;
      g.fillText(name, left, y + 90 * u);
    });
  }

  private drawBar(): void {
    this.barAt = performance.now();
    if (document.activeElement !== this.slider
      || !this.slider.matches(':active')) this.showPlace(interpolate([0, ...this.playback.ride.samples.t], [0, ...this.along],
      this.playback.time), true);
  }

  private showPlace(metres: number, live = false): void {
    if (live) this.slider.value = String(metres);
    const { ride } = this;
    const { course } = this.playback;
    const end = this.along.at(-1)!;
    const at = drawProfile(this.profile, { lapLength: Infinity,
      elevation: (d) => course.elevation(interpolate(this.along, ride.samples.d, d)) }, 0, end);
    dot(this.profile.getContext('2d')!, at(Math.min(metres, end - 0.02)), 5, '#ffc22e');
    this.clock.textContent = `${fmt.time(live ? this.playback.time
      : timeAt(ride, this.along, metres))} of ${fmt.time(this.playback.length)}`;
  }

  film(id: CameraChoice): void {
    this.cameras.choice = id;
    this.touched = performance.now();
    this.world.cut();
    for (const [k, b] of this.cameraButtons) { b.classList.toggle('on', k === id); b.setAttribute('aria-pressed', String(k === id)); }
  }

  seek(time: number): void {
    if (this.clip) return;
    this.playback.seek(time);
    this.world.cut();
    this.world.preload(this.playback);
    this.last = this.touched = performance.now(); // building the new place took a while
    this.drawBar();
  }

  private toggle(): void {
    if (!this.playing && this.playback.ended) this.seek(0);
    this.playing = !this.playing;
    this.touched = performance.now();
    this.playButton.textContent = this.playing ? 'Pause' : 'Play';
  }

  private key = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLSelectElement) return;
    if (e.key === 'Escape') { if (this.clip) this.clip.cancelled = true; else this.close(); } else if (this.clip || e.ctrlKey) return;
    else if (e.key === ' ') { if (e.target instanceof HTMLButtonElement
      || (e.target as HTMLInputElement).type === 'checkbox') return; this.toggle(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.seek(this.playback.time + (e.key === 'ArrowLeft' ? -SKIP : SKIP));
    else if (e.key.toLowerCase() === 'c') this.film(CAMERAS[(CAMERAS.findIndex((x) => x.id === this.cameras.choice)
      + 1) % CAMERAS.length].id);
    else if (e.key.toLowerCase() === 'h') this.el.classList.toggle('bare');
    else return;
    e.preventDefault();
  };

  private say(...what: (Node | string)[]): void { this.note.replaceChildren(...what); }

  /** Films the seconds that come next, as they are being shown, and keeps them as a video. */
  async saveClip(seconds = this.clipLength): Promise<void> {
    if (this.clip) return;
    const { playback, world } = this;
    if (playback.ended) { this.say('The ride is over here. Go back a little first.'); return; }
    const clip: { cancelled: boolean } = { cancelled: false };
    this.clip = clip;
    const from = playback.time;
    const step = this.rate / CLIP.fps;
    const frames = Math.max(1, Math.min(Math.round(seconds * CLIP.fps), Math.floor((playback.length - from) / step)));
    const canvas = Object.assign(document.createElement('canvas'), { width: CLIP.width, height: CLIP.height });
    const g = canvas.getContext('2d', { alpha: false })!;
    const progress = h('progress', { max: frames, value: 0, 'aria-label': 'Saving the clip' });
    this.controls.hidden = true;
    this.slider.disabled = true;
    this.saving.hidden = false;
    this.saving.replaceChildren('Saving the clip…', progress, h('button', { onClick: () => { clip.cancelled = true; } }, 'Cancel'));
    this.say();
    this.overlay.hidden = true;
    world.setPicture(CLIP);
    try {
      const video = await makeClip(canvas, frames, (i) => {
        if (i) playback.seek(from + i * step);
        world.render(playback, i ? step : 0);
        g.drawImage(world.renderer.domElement, 0, 0, CLIP.width, CLIP.height); // before the browser clears it
        if (this.numbers) this.drawNumbers(g);
        progress.value = i + 1;
      }, () => clip.cancelled);
      if (video) {
        await window.api.saveClip(video, this.ride.courseName);
        this.say('Clip saved in your Videos folder, under Cycling Trainer.',
          h('button', { onClick: () => void window.api.showClips().catch((e: Error) => this.say(e.message)) }, 'Open folder'));
      } else this.say('The clip was not saved.');
    } catch (e) { this.say(`The clip could not be saved: ${(e as Error).message}`); }
    this.clip = null;
    if (this.closed) return;
    world.setPicture(null);
    this.overlay.hidden = false;
    this.controls.hidden = false;
    this.slider.disabled = false;
    this.saving.hidden = true;
    // Back to where the clip began, so it can be taken again from another camera.
    this.seek(from);
  }

  close(): void {
    if (this.closed || this.clip) return;
    this.closed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.key);
    this.resize.disconnect();
    this.world.dispose();
    this.behind.inert = false;
    this.el.remove();
  }

  /** For automated checks: draw only when asked. */
  hold(): void { cancelAnimationFrame(this.raf); this.playing = false; }
}
