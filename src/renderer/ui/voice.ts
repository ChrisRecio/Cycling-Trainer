import type { Cue, VoiceSettings } from '../../shared/cues';

/** Speaks with the voices installed on this PC. Voices that need the internet are left out. */

const STALE = 8000; // ms; after this a cue is about something already past
const STUCK = 20_000; // ms; no cue is this long, so the voice has hung

export const localVoices = (): SpeechSynthesisVoice[] => speechSynthesis.getVoices().filter((v) => v.localService);

/** The list of voices arrives a moment after it is first asked for. */
export function onVoices(changed: () => void): void {
  localVoices();
  speechSynthesis.addEventListener('voiceschanged', changed);
}

/** The chosen voice, or else the first of: Windows' own choice in English, any English one. The cues are in English. */
export function pickVoice(voices: SpeechSynthesisVoice[], name: string): SpeechSynthesisVoice | null {
  const english = voices.filter((v) => /^en\b/i.test(v.lang));
  return voices.find((v) => v.name === name) ?? english.find((v) => v.default) ?? english[0] ?? null;
}

export class Voice {
  private waiting: { cue: Cue; at: number }[] = [];
  /** Kept here because a sentence nobody refers to can be thrown away before it ends. */
  private now: SpeechSynthesisUtterance | null = null;
  private watchdog: ReturnType<typeof setTimeout> | undefined;

  /** `onTalking` hears when a sentence starts and when there is silence again. */
  constructor(public settings: VoiceSettings, public loudness: number, private readonly onTalking: (talking: boolean) => void = () => {}) {
    speechSynthesis.cancel();
  }

  say(cue: Cue): void {
    if (!this.settings.loudness || !this.loudness || this.settings.off.includes(cue.kind)) return;
    const entry = { cue, at: performance.now() };
    // The next step of a workout does not wait behind news about the road.
    const after = cue.kind === 'workout' ? this.waiting.findIndex((w) => w.cue.kind !== 'workout') : -1;
    if (after < 0) this.waiting.push(entry);
    else this.waiting.splice(after, 0, entry);
    if (!this.now) this.next();
  }

  /** Silence, and forget what was still to be said. */
  stop(): void {
    this.waiting = [];
    clearTimeout(this.watchdog);
    this.now = null;
    speechSynthesis.cancel();
    this.onTalking(false);
  }

  private next(): void {
    clearTimeout(this.watchdog);
    this.now = null;
    const fresh = performance.now() - STALE;
    this.waiting = this.waiting.filter((w) => w.at > fresh);
    const voice = pickVoice(localVoices(), this.settings.name);
    const entry = voice ? this.waiting.shift() : undefined;
    if (!voice || !entry) {
      this.waiting = [];
      this.onTalking(false);
      return;
    }
    const u = new SpeechSynthesisUtterance(entry.cue.text);
    u.voice = voice;
    u.lang = voice.lang;
    u.volume = this.settings.loudness * this.loudness;
    u.rate = 1.05;
    const over = () => { if (this.now === u) this.next(); };
    u.onend = over;
    u.onerror = over;
    this.now = u;
    this.watchdog = setTimeout(() => { if (this.now === u) { speechSynthesis.cancel(); over(); } }, STUCK);
    this.onTalking(true);
    speechSynthesis.speak(u);
  }
}
