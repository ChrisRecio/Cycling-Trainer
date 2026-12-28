import { vi } from 'vitest';
import { rowOf } from '../../src/main/store';
import { type Api, DEFAULT_SETTINGS, type RideWithEfforts, type Settings } from '../../src/shared/api';
import { CALLS } from '../../src/shared/channels';
import type { Ride, RideHeader } from '../../src/shared/rides';
import { RideSession } from '../../src/shared/session';
import type { Course } from '../../src/shared/course';
import { bundled } from '../helpers';

/** What the simulated desktop side was asked, by the name of the call. */
export type Desk = { [K in keyof Api]: Api[K] extends (...a: never[]) => unknown ? ReturnType<typeof vi.fn> : Api[K] };

export const TRAINER = { kind: 'trainer', via: 'ant', id: '17', name: 'Tacx Flux 2' } as const;

/** Starts the real app on a page of its own, with a simulated desktop side behind it. */
export async function launch(settings: Partial<Settings> = {}, answers: Partial<Record<keyof Api, unknown>> = {}): Promise<Desk> {
  let saved: Settings = { ...structuredClone(DEFAULT_SETTINGS), profileSet: true, ...settings };
  const desk = Object.fromEntries([
    ...CALLS, 'onEndRide', 'onUpdate', 'onRemote', 'onRemoteStatus', 'onGarmin', 'onAnt', 'onBleFound', 'remoteShow', 'setLoad', 'pickBle',
  ].map((name) => [name, vi.fn(async () => undefined)])) as unknown as Desk;
  desk.settings.mockImplementation(async () => saved);
  desk.saveSettings.mockImplementation(async (s: Settings) => { saved = structuredClone(s); return saved; });
  desk.courses.mockImplementation(async () => ['mirror-lake', 'mount-diablo', 'ironman-lake-placid', 'lake-placid-roads'].map(bundled));
  desk.workouts.mockResolvedValue([]);
  desk.plan.mockResolvedValue(null);
  desk.savePlan.mockImplementation(async (p: unknown) => p);
  desk.rides.mockResolvedValue([]);
  desk.recovered.mockResolvedValue(null);
  desk.updateStatus.mockResolvedValue({ state: 'off' });
  desk.remoteStatus.mockResolvedValue({ on: false, urls: [], code: null, phones: [], problem: null });
  desk.garminStatus.mockResolvedValue({ available: true, signedIn: false, auto: false, rides: {} });
  desk.version = '1.2.3';
  for (const [name, answer] of Object.entries(answers)) {
    if (typeof answer === 'function') desk[name as 'rides'].mockImplementation(answer as () => unknown);
    else desk[name as 'rides'].mockResolvedValue(answer);
  }
  window.api = desk as unknown as Api;
  document.body.innerHTML = '<div id="app"></div>';
  // Charts and maps are drawn on nothing. What they show is looked at in the app checks.
  const pen: object = new Proxy(() => pen, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : pen), set: () => true, apply: () => pen });
  HTMLCanvasElement.prototype.getContext = (() => pen) as never;
  vi.stubGlobal('speechSynthesis', { getVoices: () => [{ name: 'Zira', lang: 'en-US', localService: true }], addEventListener: vi.fn(), cancel: vi.fn(), speak: vi.fn() });
  vi.stubGlobal('fetch', () => new Promise(() => {})); // nothing is read for the rider in the settings
  vi.resetModules();
  await import('../../src/renderer/app');
  await vi.waitFor(() => { if (!document.querySelector('main:not(.loading), [role=alert]')) throw new Error('still starting'); });
  await vi.waitFor(() => { if (!desk.antConnect.mock.calls.length && !document.querySelector('[role=alert]')) throw new Error('still starting'); });
  await settle();
  return desk;
}

/** Lets everything that was started run to its end. */
export const settle = () => new Promise<void>((done) => { setTimeout(done, 0); });

export const text = (selector = 'main'): string => document.querySelector(selector)?.textContent ?? '';

/** The button with this text, or that begins with it: on the dialog if one is open, and on the page before the tabs above it. */
export function button(name: string): HTMLButtonElement {
  const within = document.querySelector('dialog') ?? document;
  const all = [...within.querySelectorAll('button')];
  const exact = all.filter((b) => b.textContent === name);
  const found = exact.find((b) => b.closest('main')) ?? exact[0] ?? all.find((b) => b.textContent?.startsWith(name));
  if (!found) throw new Error(`No button "${name}" among: ${all.map((b) => b.textContent).join(' | ')}`);
  return found;
}

export async function press(name: string): Promise<void> {
  button(name).click();
  await settle();
}

/** The field with this label. */
export function field<T extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>(label: string): T {
  const found = [...document.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label) || l.textContent?.endsWith(label))
    ?.querySelector<T>('input, select') ?? document.querySelector<T>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`No field "${label}"`);
  return found;
}

/** Fills a field in, or picks from a list by its text. */
export async function fill(label: string, value: string): Promise<void> {
  const f = field<HTMLInputElement | HTMLSelectElement>(label);
  f.value = f.tagName === 'SELECT' ? [...(f as HTMLSelectElement).options].find((o) => o.textContent?.startsWith(value))!.value : value;
  f.dispatchEvent(new Event('input', { bubbles: true }));
  f.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

export async function tick(label: string): Promise<void> {
  const f = field(label);
  f.checked = !f.checked;
  f.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

/** A ride at an even power, ridden in the simulation. */
export function ridden(course: Course, header: Partial<RideHeader> = {}, { power = 200, seconds = 600 } = {}): Ride {
  const session = new RideSession({
    course, laps: 1, workout: null, botCount: 0, ftp: 200, ghost: null, body: { riderKg: 75, bikeKg: 9, cda: 0.32, crr: 0.005 },
    header: {
      id: 'ride-1', courseId: course.file.id, courseName: course.file.name, startedAt: new Date(Date.now() - 3600_000).toISOString(),
      startDistance: 0, demo: false, laps: 1, ...header,
    },
  });
  for (let t = 0; t < seconds; t++) session.tick(1, { power, cadence: 88, hr: 140 });
  return session.toRide();
}

/** The ride as the list of past rides holds it. */
export const listed = (ride: Ride): RideWithEfforts => rowOf(ride)!;
