import type { SavedDevice } from '../../shared/api';
import type { Link } from '../devices';
import { h } from '../ui/dom';
import type { App } from './app';

const LINK_TEXT: Record<Link, string> = { none: 'Not set up', searching: 'Searching…', live: 'Connected', lost: 'No signal' };

export function linkText({ devices }: App, kind: SavedDevice['kind']): string {
  const link = devices.link[kind];
  return kind === 'heartRate' && link === 'lost' ? 'No heartbeat' : LINK_TEXT[link];
}

/** A ride can start before the trainer is awake: the ride screen waits for it. */
export const trainerReady = ({ devices }: App): boolean => !!devices.saved('trainer');

/** What to do about the trainer, or nothing when it is heard. */
export function trainerHint(app: App): HTMLElement | null {
  const { link, antState } = app.devices;
  if (link.trainer === 'live') return null;
  const trainer = app.devices.saved('trainer');
  if (!trainer) return h('button', { onClick: () => toTrainer(app) }, 'Set up your trainer…');
  if (trainer.via === 'ant' && antState.state === 'error') return h('p', { class: 'status lost' }, antState.message ?? '');
  return h('p', {}, 'Your trainer is asleep. Start now, and turn the pedals when you are ready.');
}

/** Opens the devices, and starts looking when there is no trainer yet. */
export function toTrainer({ devices, go }: App): void {
  go('devices');
  if (!devices.saved('trainer') && devices.antState.state !== 'scanning') void devices.scanAnt();
}
