import { readFit } from './fitRead';
import { cleanWorkout, MAX_STEPS, splitStep, STEP_SECONDS, type Step, type Target, type Workout } from './workout';
import { parseZwo } from './zwo';

/** Kinds of workout file that can be imported. */
export const WORKOUT_FILES = ['zwo', 'erg', 'mrc', 'fit'];

export function parseWorkoutFile(bytes: Uint8Array, extension: string, name: string, id: string): Workout {
  const kind = extension.replace('.', '').toLowerCase();
  if (kind === 'fit') return parseFitWorkout(bytes, name, id);
  const text = new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes);
  if (kind === 'erg' || kind === 'mrc') return parseErg(text, kind, name, id);
  return parseZwo(text, name, id);
}

/** A stretch of a workout as other programs keep it. Without a target, the rider chooses. */
interface Piece { seconds: number; from: Target | null; to: Target | null }

/* ---------- .erg and .mrc: a list of times and powers ---------- */

export function parseErg(text: string, kind: 'erg' | 'mrc', fallbackName: string, id: string): Workout {
  const section = (name: string) => new RegExp(`\\[${name}\\]([\\s\\S]*?)(?:\\[END ${name}\\]|$)`, 'i').exec(text)?.[1] ?? '';
  const header = section('COURSE HEADER');
  const data = section('COURSE DATA');
  if (!data) throw new Error('This is not an .erg or .mrc workout file.');
  const field = (name: string) => new RegExp(`^\\s*${name}\\s*=[ \\t]*(.*?)\\s*$`, 'im').exec(header)?.[1] ?? '';
  const columns = /^\s*MINUTES\s+(WATTS|PERCENT\w*|FTP)\s*$/im.exec(header)?.[1].toUpperCase() ?? (kind === 'erg' ? 'WATTS' : 'PERCENT');
  // Watts written for a known FTP become shares of it, so the workout fits this rider.
  const madeFor = Number(field('FTP')) || 0;
  const target = (v: number): Target => (columns !== 'WATTS' ? { unit: 'ftp', value: Math.round(v) }
    : madeFor ? { unit: 'ftp', value: Math.round((v / madeFor) * 100) } : { unit: 'watts', value: Math.round(v) });

  const points = data.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    const [t, power] = line.trim().split(/[\s;]+/).map((x) => Number(x.replace(',', '.')));
    if (!(t >= 0) || !(power >= 0)) throw new Error(`This line cannot be read: ${line.trim().slice(0, 40)}.`);
    return { t: Math.round(t * 60), target: target(power) };
  });
  const pieces: Piece[] = [];
  for (let i = 1; i < points.length; i++) {
    const seconds = points[i].t - points[i - 1].t;
    if (seconds < 0) throw new Error('The times in this file go backwards.');
    if (seconds) pieces.push({ seconds, from: points[i - 1].target, to: points[i].target });
  }
  return build(pieces, { id, name: field('DESCRIPTION') || fallbackName, description: '' });
}

/* ---------- .fit: steps as Garmin devices keep them ---------- */

const MSG = { workout: 26, step: 27 };
const STEP = { duration: 1, length: 2, targetKind: 3, target: 4, low: 5, high: 6, targetKind2: 19, target2: 20, low2: 21, high2: 22,
  index: 254 };
const TIMES = [0, 28, 31];
const UNTIL_LAP = 5;
const REPEAT = 6;
const POWER_TARGETS = [4, 7, 8, 9, 10];
const NO_TARGET = [2, 3]; // open, or a cadence only
/** The middle of each power zone, percent of FTP, from zone 1. */
const ZONE_MIDDLES = [50, 65, 83, 98, 113, 135, 160];
const LAP_SECONDS = 300;
const MOST_PIECES = 2000;

export function parseFitWorkout(bytes: Uint8Array, fallbackName: string, id: string): Workout {
  const messages = readFit(bytes);
  const about = messages.find((m) => m.num === MSG.workout)?.fields;
  const steps = messages.filter((m) => m.num === MSG.step).map((m) => m.fields);
  if (!about || !steps.length) throw new Error('This FIT file does not hold a workout.');
  const sport = about.get(4);
  if (sport === 1 || sport === 5) throw new Error(`This is a ${sport === 1 ? 'running' : 'swimming'} workout.`);
  const num = (f: Map<number, number | string>, key: number) => { const v = f.get(key); return typeof v === 'number' ? v : undefined; };
  steps.sort((a, b) => (num(a, STEP.index) ?? 0) - (num(b, STEP.index) ?? 0));

  let untilLap = false;
  const pieces: Piece[] = [];
  const starts: number[] = [];
  for (const f of steps) {
    starts.push(pieces.length);
    const kind = num(f, STEP.duration) ?? UNTIL_LAP;
    const length = num(f, STEP.length);
    if (kind === REPEAT) {
      const again = pieces.slice(starts[length ?? -1] ?? pieces.length);
      for (let i = 1; i < (num(f, STEP.target) ?? 1) && again.length && pieces.length < MOST_PIECES; i++) pieces.push(...again);
      continue;
    }
    if (kind !== UNTIL_LAP && !TIMES.includes(kind)) throw new Error('A step in this file does not end by time, such as after a distance.');
    if (kind === UNTIL_LAP || !length) untilLap = true;
    const target = targetOf(f);
    pieces.push({ seconds: kind === UNTIL_LAP || !length ? LAP_SECONDS : Math.round(length / 1000), from: target, to: target });
  }
  if (!pieces.some((p) => p.from)) throw new Error('This workout has no power targets.');
  const text = (v: number | string | undefined) => (typeof v === 'string' ? v : '');
  return build(pieces, {
    id, name: text(about.get(8)) || fallbackName,
    description: [text(about.get(17)), untilLap ? 'Steps that ended when you pressed the lap button are 5 minutes long here.'
      : ''].filter(Boolean).join(' '),
  });

  function targetOf(f: Map<number, number | string>): Target | null {
    for (const [kindKey, zoneKey, lowKey, highKey] of [
      [STEP.targetKind, STEP.target, STEP.low, STEP.high], [STEP.targetKind2, STEP.target2, STEP.low2, STEP.high2],
    ]) {
      const kind = num(f, kindKey);
      if (kind === undefined || !POWER_TARGETS.includes(kind)) continue;
      const zone = num(f, zoneKey) ?? 0;
      if (zone > 0) return { unit: 'ftp', value: ZONE_MIDDLES[Math.min(zone, ZONE_MIDDLES.length) - 1] };
      const low = num(f, lowKey) || num(f, highKey);
      const high = num(f, highKey) || low;
      if (!low || !high) continue;
      // Over 1000 means watts plus 1000; anything less is a share of FTP.
      const watts = low > 1000;
      return { unit: watts ? 'watts' : 'ftp', value: Math.round((low + high) / 2) - (watts ? 1000 : 0) };
    }
    if (!NO_TARGET.includes(num(f,
      STEP.targetKind) ?? 2)) throw new Error('A step in this file aims for heart rate or speed instead of power.');
    return null;
  }
}

/* ---------- shared: pieces to steps ---------- */

const same = (a: Target | null, b: Target | null) => a?.unit === b?.unit && a?.value === b?.value;

function build(pieces: Piece[], about: Pick<Workout, 'id' | 'name' | 'description'>): Workout {
  const steps = toSteps(joined(pieces)).flatMap(splitStep);
  if (!steps.length) throw new Error('This file has no workout steps.');
  if (steps.length > MAX_STEPS) throw new Error(`This workout has more than ${MAX_STEPS} steps.`);
  return cleanWorkout({ ...about, steps });
}

/** Even stretches that follow each other become one, and moments too short to ride go to the next stretch. */
function joined(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  let spare = 0;
  for (const p of pieces) {
    if (p.seconds + spare < STEP_SECONDS.min) { spare += p.seconds; continue; }
    const last = out.at(-1);
    if (last && same(last.from, last.to) && same(last.to, p.from) && same(p.from, p.to)) last.seconds += p.seconds + spare;
    else out.push({ ...p, seconds: p.seconds + spare });
    spare = 0;
  }
  if (out.length) out.at(-1)!.seconds += spare;
  return out;
}

function toSteps(pieces: Piece[]): Step[] {
  const steps: Step[] = [];
  const even = (p: Piece | undefined): p is Piece & { from: Target } => !!p?.from && same(p.from, p.to);
  const alike = (a: Piece, b: Piece | undefined) => !!b && a.seconds === b.seconds && same(a.from, b.from) && same(a.to, b.to);
  for (let i = 0; i < pieces.length; i++) {
    const [p, rest] = [pieces[i], pieces[i + 1]];
    const { seconds, from, to } = p;
    if (!from || !to) { steps.push({ kind: 'free', seconds }); continue; }
    if (!even(p)) {
      const kind = i === 0 && to.value > from.value ? 'warmup' : i === pieces.length - 1 && to.value < from.value ? 'cooldown' : 'change';
      steps.push({ kind, seconds, from, to });
      continue;
    }
    let repeat = 1;
    if (even(rest) && (rest.from.unit !== from.unit || rest.from.value < from.value)) {
      while (repeat < 50 && alike(p, pieces[i + 2 * repeat]) && alike(rest, pieces[i + 2 * repeat + 1])) repeat++;
    }
    if (repeat > 1) {
      steps.push({ kind: 'intervals', repeat, on: { seconds, target: from }, off: { seconds: rest!.seconds, target: rest!.from! } });
      i += 2 * repeat - 1;
    } else steps.push({ kind: 'steady', seconds, target: from });
  }
  return steps;
}
