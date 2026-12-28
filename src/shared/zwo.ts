import { cleanWorkout, MAX_STEPS, splitStep, type Step, type Target, type Workout } from './workout';

/** Reads Zwift workout files (.zwo). Powers in them are shares of FTP, so 0.75 means 75%. */

function decode(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]{1,6});/gi, (m, n: string) => character(parseInt(n, 16), m))
    .replace(/&#(\d{1,7});/g, (m, n: string) => character(Number(n), m))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
}
const character = (code: number, original: string) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : original);

/** Things a file may hold that do not change the effort. */
const IGNORED = new Set(['textevent', 'textnotification', 'gameplayevent']);

export function parseZwo(xml: string, fallbackName: string, id: string): Workout {
  const text = xml.replace(/<!--[\s\S]*?-->/g, '');
  if (!/<workout_file[\s>]/i.test(text)) throw new Error('This is not a Zwift workout file.');
  const field = (name: string) => decode(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(text)?.[1] ?? '');
  if (/^run/i.test(field('sportType'))) throw new Error('This is a running workout.');
  const body = /<workout>([\s\S]*?)<\/workout>/i.exec(text)?.[1] ?? '';

  const steps: Step[] = [];
  for (const m of body.matchAll(/<(\w+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g)) {
    const kind = m[1].toLowerCase();
    if (IGNORED.has(kind)) continue;
    const attrs = new Map([...m[2].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) =>
      [a[1].toLowerCase(), Number(a[2] ?? a[3])]));
    steps.push(...splitStep(step(kind, m[1], attrs)));
  }
  if (!steps.length) throw new Error('This file has no workout steps.');
  if (steps.length > MAX_STEPS) throw new Error(`This workout has more than ${MAX_STEPS} steps.`);
  return cleanWorkout({ id, name: field('name') || fallbackName, description: field('description'), steps });
}

function step(kind: string, name: string, attrs: Map<string, number>): Step {
  const seconds = (key = 'duration') => {
    const v = attrs.get(key);
    if (v === undefined || !(v >= 0)) throw new Error(`A ${name} step in this file has no time.`);
    return Math.round(v);
  };
  /** The first of several names that is present; Zwift has used different ones over the years. */
  const share = (...keys: string[]): number => {
    for (const k of keys) { const v = attrs.get(k); if (v !== undefined && v > 0) return v; }
    throw new Error(`A ${name} step in this file has no power as a share of FTP.`);
  };
  const target = (v: number): Target => ({ unit: 'ftp', value: Math.round(v * 100) });
  const even = (power: string, low: string, high: string) => (attrs.has(power) ? share(power)
    : (share(low, high) + share(high, low)) / 2);

  switch (kind) {
    case 'warmup': case 'cooldown': case 'ramp': {
      let from = share('powerlow', 'power', 'powerhigh');
      let to = share('powerhigh', 'power', 'powerlow');
      if (kind === 'cooldown' && from < to) [from, to] = [to, from]; // some programs write the two the wrong way round
      return { kind: kind === 'ramp' ? 'change' : kind, seconds: seconds(), from: target(from), to: target(to) };
    }
    case 'steadystate': case 'solidstate':
      return { kind: 'steady', seconds: seconds(), target: target(even('power', 'powerlow', 'powerhigh')) };
    case 'intervalst': return {
      kind: 'intervals', repeat: attrs.get('repeat') || 1,
      on: { seconds: seconds('onduration'), target: target(even('onpower', 'poweronlow', 'poweronhigh')) },
      off: attrs.get('offduration')
        ? { seconds: seconds('offduration'), target: target(even('offpower', 'powerofflow', 'poweroffhigh')) }
        : { seconds: 0, target: target(0.5) },
    };
    case 'freeride': case 'maxeffort': return { kind: 'free', seconds: seconds() };
    default: throw new Error(`This file has a kind of step this app does not know: ${name}.`);
  }
}
