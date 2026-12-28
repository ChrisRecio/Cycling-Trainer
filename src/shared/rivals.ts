import { NAMES, random } from './bots';
import type { Ride } from './rides';

/** What a rider is good at. Everything here is relative to a rider of the same field without a speciality. */
export interface Style {
  id: string;
  name: string;
  /** What to expect of them in a race. */
  about: string;
  kg: [number, number];
  /** Watts per kilogram. */
  power: number;
  /** Air drag for their size. */
  air: number;
  /** How much harder than usual they ride uphill. */
  climbs: number;
  /** Times FTP in the last metres. */
  sprint: number;
  /** Attempts to get away in a race. */
  attacks: number;
}

export const STYLES = [
  { id: 'climber', name: 'Climber', about: 'Light, and pushes hardest where it is steep.', kg: [52, 62], power: 1.075, air: 0.99,
    climbs: 1.7, sprint: 1.5, attacks: 2 },
  { id: 'sprinter', name: 'Sprinter', about: 'Heavy and strong on the flat. Do not take them to the last 300 metres.', kg: [76, 88],
    power: 0.955, air: 0.985, climbs: 0.6, sprint: 2.5, attacks: 0.5 },
  { id: 'timeTrialist', name: 'Time trialist', about: 'Low on the bike and steady all day, with no sprint.', kg: [68, 80], power: 0.955,
    air: 0.945, climbs: 0.6, sprint: 1.5, attacks: 0.5 },
  { id: 'attacker', name: 'Attacker', about: 'Tries to get away again and again.', kg: [60, 72], power: 1.02, air: 0.995, climbs: 1.2,
    sprint: 1.8, attacks: 6 },
  { id: 'allRounder', name: 'All-rounder', about: 'No weak spot, and nothing they are best at.', kg: [62, 76], power: 1.02, air: 0.965,
    climbs: 1, sprint: 2, attacks: 2 },
] as const satisfies readonly Style[];

export interface Rival {
  name: string;
  style: Style;
  riderKg: number;
  /** How good they are among riders of their kind, around 1. */
  talent: number;
}

/** The same riders every time, so that you get to know them. */
export const RIVALS: readonly Rival[] = NAMES.map((name, i) => {
  const rnd = random(4100 + i);
  const style: Style = STYLES[i % STYLES.length];
  return { name, style, riderKg: Math.round(style.kg[0] + rnd() * (style.kg[1] - style.kg[0])), talent: 1 + (rnd() + rnd() - 1) * 0.045 };
});
const byName = new Map(RIVALS.map((r) => [r.name, r]));
export const rivalOf = (name: string): Rival | undefined => byName.get(name);

/** A rider on the start list. It is saved with the ride, so a race that was cut off goes on with the same riders. */
export interface Entry {
  name: string;
  /** Stronger or weaker than usual, because of how the last races against you went. */
  form: number;
  /** You beat them last time, so they make their move before the finish. */
  early: boolean;
  /** Earlier races in which they finished ahead of you, and behind you. */
  ahead: number;
  behind: number;
}

export interface Meeting {
  rideId: string;
  courseName: string;
  startedAt: string;
  /** Seconds they finished after you; negative when they were ahead. */
  gap: number;
}
export type RidesRaced = Pick<Ride, 'id' | 'courseName' | 'startedAt' | 'demo' | 'race'>;

/** Every race against each rider, the newest first. It is read from your rides, so deleting a ride forgets its race. */
export function meetings(rides: readonly RidesRaced[]): Map<string, Meeting[]> {
  const met = new Map<string, Meeting[]>();
  for (const r of [...rides].sort((a, b) => b.startedAt.localeCompare(a.startedAt))) {
    const results = r.race?.entries && !r.demo ? r.race.results : undefined;
    const you = results?.find((x) => x.you);
    if (!you) continue;
    for (const x of results!) {
      if (x.you || !byName.has(x.name)) continue;
      const list = met.get(x.name) ?? [];
      list.push({ rideId: r.id, courseName: r.courseName, startedAt: r.startedAt, gap: x.seconds - you.seconds });
      met.set(x.name, list);
    }
  }
  return met;
}

const FORM = { trained: 0.01, most: 0.03, easy: -0.005, least: -0.01 };

/** How a rider comes to the next race. */
export function entry(name: string, met: readonly Meeting[] = []): Entry {
  const beaten = (m: Meeting) => m.gap > 0;
  const lost = met.length > 0 && beaten(met[0]);
  const change = met.findIndex((m) => beaten(m) !== lost);
  const streak = change < 0 ? met.length : change;
  const behind = met.filter(beaten).length;
  return {
    name, ahead: met.length - behind, behind, early: lost,
    // Losing to you makes them train; winning again and again makes them take it easier.
    form: lost ? Math.min(FORM.most, streak * FORM.trained) : streak ? Math.max(FORM.least, streak * FORM.easy) : 0,
  };
}

/** Who turns up: riders you have met are more likely to be there again. */
export function startList(count: number, rides: readonly RidesRaced[], seed: number): Entry[] {
  const rnd = random(seed);
  const met = meetings(rides);
  return RIVALS.map((r) => ({ name: r.name, draw: rnd() + Math.min(3, met.get(r.name)?.length ?? 0) * 0.2 }))
    .sort((a, b) => b.draw - a.draw).slice(0, count).map(({ name }) => entry(name, met.get(name)));
}
