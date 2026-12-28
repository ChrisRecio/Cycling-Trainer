import type { RideSession } from './session';
import type { Way } from './roads';
import type { Segment } from './segments';
import type { Block, RunEvent } from './workout';

/** What a voice says during a ride. Everything here is written to be heard: units in words, no symbols. */

export const CUES = [
  { id: 'workout', name: 'Workout steps' },
  { id: 'climbs', name: 'Climbs and sprints' },
  { id: 'race', name: 'Races, past rides and the finish' },
  { id: 'junctions', name: 'Junctions' },
  { id: 'fuel', name: 'Eating and drinking' },
] as const;
export type CueKind = (typeof CUES)[number]['id'];
export interface Cue { kind: CueKind; text: string }

export interface VoiceSettings {
  /** 0 to 1; at 0 nothing is said. */
  loudness: number;
  /** The chosen voice; empty for the one Windows uses. */
  name: string;
  /** Kinds that are not spoken. Kept this way round so a kind added later is heard. */
  off: CueKind[];
}
export const DEFAULT_VOICE: VoiceSettings = { loudness: 0.8, name: '', off: [] };

export function cleanVoice(v: Partial<VoiceSettings> | null | undefined): VoiceSettings {
  const { loudness, name, off } = v ?? {};
  return {
    loudness: typeof loudness === 'number' && Number.isFinite(loudness) ? Math.min(1, Math.max(0, loudness)) : DEFAULT_VOICE.loudness,
    name: typeof name === 'string' ? name : '',
    off: CUES.map((c) => c.id).filter((id) => Array.isArray(off) && off.includes(id)),
  };
}

/* ---------- words ---------- */

const some = (n: number | string, one: string) => `${n} ${one}${Number(n) === 1 ? '' : 's'}`;
const plain = (n: number) => String(Number(n.toFixed(1))); // 2, not 2.0

export function sayTime(seconds: number): string {
  const t = Math.max(0, Math.round(seconds));
  const [hh, mm, ss] = [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60];
  return [hh && some(hh, 'hour'), mm && some(mm, 'minute'), (ss || t < 60) && some(ss, 'second')].filter(Boolean).join(' ');
}

export function sayDistance(m: number, imperial: boolean): string {
  if (imperial) {
    const miles = m / 1609.344;
    return miles >= 0.95 ? some(plain(miles), 'mile') : `${Math.max(50, Math.round((m * 3.28084) / 50) * 50)} feet`;
  }
  return m >= 950 ? some(plain(m / 1000), 'kilometre') : `${Math.max(10, Math.round(m / 10) * 10)} metres`;
}

export const sayPlace = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

export function sayStep(b: Block): string {
  const effort = b.from === null ? 'your own effort' : b.from === b.to ? some(b.from, 'watt') : `${b.from} to ${b.to} watts`;
  return `${b.label}. ${sayTime(b.end - b.start)}, ${effort}.`;
}

/** Climbs on roads without a name are called after their place, which says nothing out loud. */
const nameOf = (s: Segment) => (/^(Climb|Sprint) at /.test(s.name) ? s.name.split(' ')[0] : s.name);

const DIRECTION = { left: 'left', straight: 'straight on', right: 'right' };
/** The town is said only when two ways have the same road name. */
const wayOf = (w: Way, ways: Way[]) =>
  `${DIRECTION[w.side]}, ${w.name}${w.towards && ways.some((o) => o !== w && o.name === w.name) ? ` towards ${w.towards}` : ''}`;

/* ---------- when to say it ---------- */

const NEXT_STEP = 10; // seconds before a step ends
const SHORT_STEP = 15; // seconds; a step this short is over before the next could be announced in it
const CLIMB = { metres: 300, seconds: 30 }; // how far ahead, whichever is more
export const JUNCTION_SEEN = { metres: 400, seconds: 40 };
const LONG_CLIMB = 2000; // metres; these get a word near the top
const RACE = { every: 300, first: 60, settled: 10, apart: 45 }; // seconds

/** Watches a ride and says what a rider would otherwise have to read. Asks nothing of the screen, so tests can ride with it. */
export class Announcer {
  private step = -1;
  private toldNext = -1;
  private readonly told = new Set<string>();
  private toldWay = '';
  private place: number | null = null;
  /** A place not yet held for long enough to mention. */
  private newPlace = { place: 0, since: 0 };
  private raceAt: number;
  private distance: number;
  private finished: boolean;

  constructor(private readonly session: RideSession, private readonly imperial: boolean) {
    this.raceAt = session.time;
    this.distance = session.distance;
    this.finished = !!session.crossed;
  }

  /** Call after every move. */
  update(): Cue[] {
    const { session } = this;
    if (!session.running) return [];
    const out = [...this.workout(), ...this.junction(), ...this.climbs(), ...this.finish(), ...this.race()];
    this.distance = session.distance;
    return out;
  }

  private once(key: string): boolean {
    if (this.told.has(key)) return false;
    this.told.add(key);
    return true;
  }

  /** The road matters less than the steps while the trainer holds the watts. */
  private get held(): boolean { const { workout } = this.session; return !!workout && !workout.done && workout.hold; }

  private workout(): Cue[] {
    const run = this.session.workout;
    if (!run || run.done) return [];
    const index = run.blocks.indexOf(run.block);
    const out: Cue[] = [];
    if (index !== this.step) {
      this.step = index;
      if (this.toldNext !== index) out.push({ kind: 'workout', text: sayStep(run.block) });
    }
    if (this.toldNext > index && run.remaining > NEXT_STEP) this.toldNext = index; // this step was made longer
    if (run.next && this.toldNext <= index && run.remaining <= NEXT_STEP && run.block.end - run.block.start >= SHORT_STEP) {
      this.toldNext = index + 1;
      out.push({ kind: 'workout', text: `Next: ${sayStep(run.next)}` });
    }
    return out;
  }

  /** The end of a workout or the result of a test. Steps are announced by `update`. */
  event(e: RunEvent): Cue[] {
    if (e.type === 'done') return [{ kind: 'workout', text: 'Workout complete.' }];
    return e.type === 'ftp' ? [{ kind: 'workout', text: `That makes your F T P ${e.ftp} watts.` }] : [];
  }

  private climbs(): Cue[] {
    const { session, imperial } = this;
    const { timer, distance, course } = session;
    if (session.dir < 0 || this.held) return [];
    const { active } = timer;
    if (active) {
      const { segment } = active;
      const left = active.lap * course.lapLength + segment.end - distance;
      const near = imperial ? 804.672 : 1000;
      if (segment.kind !== 'climb' || segment.end - segment.start < LONG_CLIMB || left > near
        || !this.once(`top ${segment.id} ${active.startedAt}`)) return [];
      return [{ kind: 'climbs', text: `${imperial ? 'Half a mile' : '1 kilometre'} to the top.` }];
    }
    const next = timer.next(distance, session.finish);
    if (!next || next.distance > Math.max(CLIMB.metres, CLIMB.seconds * session.speed)) return [];
    const { segment } = next;
    if (!this.once(`ahead ${segment.id} ${Math.round((distance + next.distance) / 10)}`)) return [];
    const size = segment.kind === 'climb'
      ? ` ${sayDistance(segment.end - segment.start, imperial)} at ${plain(segment.avgGrade * 100)} percent.` : '';
    return [{ kind: 'climbs', text: `${nameOf(segment)} in ${sayDistance(next.distance, imperial)}.${size}` }];
  }

  /** A climb or sprint was finished. `best` is the fastest time before this one. */
  effort(segment: Segment, seconds: number, best: number | undefined): Cue[] {
    if (this.held) return [];
    const compared = best === undefined ? '' : seconds < best ? ' Your best yet.'
      : ` ${sayTime(Math.max(1, seconds - best))} off your best.`;
    return [{ kind: 'climbs', text: `${segment.kind === 'climb' ? 'Climb' : 'Sprint'} done in ${sayTime(seconds)}.${compared}` }];
  }

  private finish(): Cue[] {
    const { session, imperial } = this;
    if (session.crossed) {
      if (this.finished) return [];
      this.finished = true;
      const { place } = session;
      return [{ kind: 'race', text: `You finished${place ? ` ${sayPlace(place)}` : ''} in ${sayTime(session.crossed.time)}.` }];
    }
    const last = session.line - (imperial ? 1609.344 : 1000);
    if (this.held || session.dir < 0 || this.distance >= last || session.distance < last || !this.once('last')) return [];
    this.raceAt = session.time;
    return [{ kind: 'race', text: `${imperial ? '1 mile' : '1 kilometre'} to go.${session.race ? ` ${this.standing()}` : ''}` }];
  }

  private race(): Cue[] {
    const { session } = this;
    const { time } = session;
    if (session.crossed) return [];
    if (session.race) {
      const place = session.place!;
      if (place !== this.newPlace.place) this.newPlace = { place, since: time };
      this.place ??= time >= RACE.first ? place : null; // everybody changes places at the start
      const since = time - this.raceAt;
      const moved = this.place !== null && place !== this.place && time - this.newPlace.since >= RACE.settled && since >= RACE.apart;
      if (!moved && since < RACE.every) return [];
      const was = this.place;
      this.place = place;
      this.raceAt = time;
      return [{ kind: 'race', text: moved ? `${place < was! ? 'Up' : 'Down'} to ${sayPlace(place)}. ${this.gaps()}` : this.standing() }];
    }
    if (!session.ghost || time - this.raceAt < RACE.every) return [];
    this.raceAt = time;
    const lead = session.ghost.lead(time, session.distance);
    if (lead === null) return [];
    return [{ kind: 'race', text: Math.abs(lead) < 1 ? 'Level with your past ride.'
      : `${sayTime(Math.abs(lead))} ${lead > 0 ? 'ahead of' : 'behind'} your past ride.` }];
  }

  private standing(): string {
    const { race, place } = this.session;
    return `You are ${sayPlace(place!)} of ${race!.bots.length + 1}. ${this.gaps()}`;
  }

  /** The riders just ahead and just behind, in seconds at your own speed. */
  private gaps(): string {
    const { race, distance, speed } = this.session;
    const by = race!.bots.filter((b) => !b.finished).map((b) => ({ name: b.name, gap: b.d - distance })).sort((a, b) =>
      Math.abs(a.gap) - Math.abs(b.gap));
    const say = (r: { name: string; gap: number } | undefined, where: string) => {
      if (!r) return '';
      const seconds = Math.round(Math.abs(r.gap) / Math.max(3, speed));
      return `${r.name} is ${seconds < 2 ? 'just' : sayTime(seconds)} ${where}.`;
    };
    return [say(by.find((r) => r.gap > 0), 'ahead'), say(by.find((r) => r.gap <= 0), 'behind')].filter(Boolean).join(' ');
  }

  private junction(): Cue[] {
    const { junction, speed, distance } = this.session;
    if (!junction || junction.distance > Math.max(JUNCTION_SEEN.metres, JUNCTION_SEEN.seconds * speed)) return [];
    const { ways, picked, final } = junction;
    const at = Math.round((distance + junction.distance) / 10);
    const taken = ways[picked];
    const way = wayOf(taken, ways);
    if (final) {
      this.told.add(`junction ${at}`); // too late to choose
      // Going straight on is only news when you were told something else.
      if (!this.once(`turn ${at}`) || (taken.side === 'straight' && this.toldWay === way)) return [];
      return [{ kind: 'junctions', text: taken.side === 'straight' ? `Going ${way}.` : `Turning ${way}.` }];
    }
    if (!this.once(`junction ${at}`)) return [];
    this.toldWay = way;
    const others = ways.filter((w) => w !== taken).map((w) => `${wayOf(w, ways)}${w.deadEnd ? ', a dead end' : ''}`);
    return [{ kind: 'junctions',
      text: `Junction in ${sayDistance(junction.distance, this.imperial)}. You are going ${way}. ${others.length
      ? `Or ${others.join('. Or ')}.` : ''}`.trim() }];
  }
}
