import type { Weather } from '../../shared/weather';
import { mix, type Heard, type Volumes } from '../../shared/sounds';

/** Everything heard during a ride. It is all made here from noise and clicks, so there are no recordings to license. */

const EASE = 0.12; // seconds for a loudness to settle
const UNDER_VOICE = 0.35;

/** Impulses at a steady rate with a little unevenness. Filters after them give the ring of metal. */
function ticks(ctx: BaseAudioContext, count: number, uneven: number, accent = 0): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < count; i++) {
    const at = Math.floor(((i + (Math.random() - 0.5) * uneven) / count) * data.length + data.length) % data.length;
    data[at] = (0.75 + 0.25 * Math.random()) * (1 + accent * Math.sin((i / count) * Math.PI * 4));
  }
  return buffer;
}

function noise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = ctx.sampleRate * seconds;
  const fade = ctx.sampleRate / 10;
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const raw = new Float32Array(length + fade);
    // Pink: equal loudness in every octave, like moving air. (Paul Kellet's filter.)
    let [p, q, r] = [0, 0, 0];
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      p = 0.99765 * p + w * 0.099046;
      q = 0.963 * q + w * 0.2965164;
      r = 0.57 * r + w * 1.0526913;
      raw[i] = (p + q + r + w * 0.1848) * 0.12;
    }
    // The start fades in over what follows the end, so the loop has no seam.
    for (let i = 0; i < fade; i++) raw[i] = raw[i] * Math.sqrt(i / fade) + raw[length + i] * Math.sqrt(1 - i / fade);
    buffer.copyToChannel(raw.subarray(0, length), c);
  }
  return buffer;
}

interface Song { from: number; to: number; note: number; gap: number; notes: [number, number] }
const SONGS: Song[] = [
  { from: 3100, to: 2500, note: 0.11, gap: 0.07, notes: [3, 6] }, // falling chirps
  { from: 3900, to: 4500, note: 0.05, gap: 0.05, notes: [6, 13] }, // trill
  { from: 2700, to: 3300, note: 0.24, gap: 0.16, notes: [2, 3] }, // slow whistle
  { from: 5200, to: 4300, note: 0.07, gap: 0.12, notes: [2, 5] }, // high, thin
];

/** How often birds sing, against a sunny afternoon. */
const BIRDS: Record<Weather, number> = { day: 1, morning: 2.2, evening: 0.8, overcast: 0.5, rain: 0 };

export class RideSound {
  /** Turned down while the voice speaks. */
  talking = false;
  private readonly master: GainNode;
  private readonly wind: { gain: GainNode; tone: BiquadFilterNode };
  private readonly tyres: GainNode;
  private readonly chain: { gain: GainNode; rate: AudioParam };
  private readonly freewheel: { gain: GainNode; rate: AudioParam };
  private readonly other: { gain: GainNode; tone: BiquadFilterNode; pan: StereoPannerNode; clicks: GainNode; rate: AudioParam };
  private readonly nature: GainNode;
  private readonly leaves: GainNode;
  private nextSong = 1.5;
  private gust = 0;
  private readonly birds: number;

  constructor(readonly ctx: BaseAudioContext, private readonly volumes: Volumes, weather: Weather = 'day', public loudness = 1, birds = 1) {
    this.birds = BIRDS[weather] * birds;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -12;
    this.master.connect(limit).connect(ctx.destination);

    const air = noise(ctx, 7);
    const filter = (type: BiquadFilterType, frequency: number, q = 0.7) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = frequency;
      f.Q.value = q;
      return f;
    };
    const silent = () => { const g = ctx.createGain(); g.gain.value = 0; return g; };
    const play = (buffer: AudioBuffer, at = 0) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.start(0, at);
      return s;
    };
    const line = (...nodes: AudioNode[]) => nodes.reduce((a, b) => a.connect(b));

    this.wind = { gain: silent(), tone: filter('lowpass', 400, 0.5) };
    line(play(air), filter('highpass', 60), this.wind.tone, this.wind.gain, this.master);
    this.tyres = silent();
    line(play(air, 3), filter('bandpass', 750, 0.55), this.tyres, this.master);

    const chain = play(ticks(ctx, 100, 0.35, 0.3));
    this.chain = { gain: silent(), rate: chain.playbackRate };
    line(chain, filter('bandpass', 2300, 1.6), filter('lowpass', 4200), this.chain.gain, this.master);

    // Two resonances, for the shell of the hub and the snap of the pawls.
    const ratchet = ticks(ctx, 100, 0.06);
    const hub = (to: AudioNode) => {
      const s = play(ratchet);
      line(s, filter('bandpass', 2700, 5), to);
      line(s, filter('bandpass', 5400, 3), to);
      return s.playbackRate;
    };
    const free = silent();
    this.freewheel = { gain: free, rate: hub(free) };
    free.connect(this.master);

    this.other = { gain: silent(), tone: filter('lowpass', 1700, 0.5), pan: ctx.createStereoPanner(), clicks: silent(), rate: null! };
    line(play(air, 5), filter('highpass', 180), this.other.tone, this.other.gain, this.other.pan, this.master);
    this.other.rate = hub(this.other.clicks);
    line(this.other.clicks, this.other.pan);

    this.nature = ctx.createGain();
    this.nature.gain.value = volumes.nature;
    this.nature.connect(this.master);
    this.leaves = silent();
    line(play(air, 1.7), filter('highpass', 1800, 0.4), filter('lowpass', 6500, 0.4), this.leaves, this.nature);
    if (weather === 'rain') {
      const rain = ctx.createGain();
      rain.gain.value = 0.16;
      line(play(air, 4), filter('highpass', 900, 0.4), filter('lowpass', 9000, 0.4), rain, this.nature);
      line(play(ticks(ctx, 70, 9)), filter('bandpass', 1500, 2.5), rain); // drops on your helmet
    }
  }

  /** Call often. `heard` is null while the ride is paused, which fades everything out. */
  update(heard: Heard | null, dt: number): void {
    const { currentTime: now } = this.ctx;
    const ease = (p: AudioParam, v: number, slow = EASE) => p.setTargetAtTime(v, now, slow);
    ease(this.master.gain, heard ? this.loudness * (this.talking ? UNDER_VOICE : 1) : 0, 0.25);
    if (!heard) return;
    const l = mix(heard);
    const v = this.volumes;
    this.gust += dt;
    const gust = 1 + 0.16 * Math.sin(this.gust * 0.9) + 0.11 * Math.sin(this.gust * 2.3 + 1);
    ease(this.wind.gain.gain, l.wind * gust * v.road * 0.95);
    ease(this.wind.tone.frequency, l.windTone * gust);
    ease(this.tyres.gain, l.tyres * v.road * 0.3);
    ease(this.chain.gain.gain, l.chain * v.bike * 0.9);
    ease(this.freewheel.gain.gain, l.freewheel * v.bike * 1.8, 0.03);
    ease(this.other.gain.gain, l.other * v.riders * 0.6);
    ease(this.other.clicks.gain, l.otherClicks ? l.other * v.riders * 0.8 : 0);
    ease(this.other.tone.frequency, l.otherTone);
    ease(this.other.pan.pan, l.otherPan);
    // The buffers hold 100 ticks a second.
    if (l.links) ease(this.chain.rate, l.links / 100);
    if (l.clicks) ease(this.freewheel.rate, l.clicks / 100);
    if (l.otherClicks) ease(this.other.rate, l.otherClicks / 100);
    ease(this.leaves.gain, 0.035 * (1 + 0.6 * Math.sin(this.gust * 0.31) + 0.3 * Math.sin(this.gust * 0.83)), 0.5);
    this.nextSong -= dt;
    if (this.nextSong <= 0) {
      this.nextSong = (2 + Math.random() * 9) / Math.max(0.1, this.birds);
      if (v.nature > 0 && this.birds > 0) this.sing(now + 0.05);
    }
  }

  private sing(at: number): void {
    const { ctx } = this;
    const s = SONGS[Math.floor(Math.random() * SONGS.length)];
    const pitch = 0.92 + Math.random() * 0.16;
    const near = Math.random();
    const out = ctx.createStereoPanner();
    out.pan.value = Math.random() * 1.6 - 0.8;
    out.connect(this.nature);
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    env.gain.value = 0;
    osc.connect(env).connect(out);
    const count = s.notes[0] + Math.floor(Math.random() * (s.notes[1] - s.notes[0] + 1));
    const loud = 0.012 + 0.03 * near * near;
    let t = at;
    for (let i = 0; i < count; i++) {
      osc.frequency.setValueAtTime(s.from * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(s.to * pitch, t + s.note);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(loud, t + s.note * 0.25);
      env.gain.linearRampToValueAtTime(0, t + s.note);
      t += s.note + s.gap;
    }
    osc.start(at);
    osc.stop(t);
    osc.onended = () => out.disconnect();
  }

  /** A short tune: rising for something good. */
  chime(good: boolean): void {
    if (!this.loudness) return;
    const { ctx } = this;
    (good ? [523, 659, 784] : [523, 587]).forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + i * 0.14;
      osc.frequency.value = f;
      osc.type = 'triangle';
      gain.gain.setValueAtTime(0.18 * this.loudness, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.5);
    });
  }

  close(): void {
    if (this.ctx instanceof AudioContext) void this.ctx.close();
  }
}
