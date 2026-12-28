import type { SavedDevice } from '../../shared/api';
import { h } from '../ui/dom';
import type { App, Page } from './app';
import { calibrate } from './calibration';
import { linkText } from './trainer';

type Kind = SavedDevice['kind'];
type Heard = { id: string; name: string };

/** The Trainer and sensors tab. */
export class DevicesPage implements Page {
  /** What went wrong with the last Bluetooth search. */
  private bleNote = '';
  private blePicking: Kind | null = null;
  private bleFound: Heard[] = [];
  /** What the search calls the chosen device. Unlike the page's own name for it, this stays the same between starts. */
  private picked = '';

  constructor(private readonly app: App) {}

  /** The Bluetooth search found these so far. */
  heard(list: Heard[]): void {
    this.bleFound = list;
    if (this.blePicking) this.app.render();
  }

  view(): HTMLElement {
    const { devices } = this.app;
    return h('div', { class: 'device-layout' },
      this.stick(),
      this.block('trainer', 'Smart trainer', devices.link.trainer === 'live' ? this.calibration() : null),
      this.block('heartRate', 'Heart rate monitor'),
      this.block('power', 'Power meter (optional)', h('p', { class: 'small' }, 'Its watts and cadence are used instead of the trainer’s.')),
      this.block('cadence', 'Cadence sensor (optional)',
        h('p', { class: 'small' }, 'Worth adding if your trainer’s cadence is missing or jumps about.')),
      this.bleNote ? h('p', { class: 'status lost wide' }, this.bleNote) : null);
  }

  private stick(): HTMLElement {
    const { devices } = this.app;
    const { state, message } = devices.antState;
    return h('section', { class: 'panel wide' },
      h('h2', {}, 'ANT+ stick'),
      h('p', { class: state === 'error' ? 'status lost' : 'status' }, {
        error: message ?? '',
        off: 'Search to find your trainer and sensors.',
        scanning: 'Searching. Turn the pedals and wear the heart rate strap so both wake up.',
        connected: 'Following your chosen devices.',
      }[state]),
      h('button', { class: 'primary', disabled: state === 'scanning', onClick: () => void devices.scanAnt() }, 'Search ANT+'));
  }

  /** The device chosen for one purpose, and others to choose instead. */
  private block(kind: Kind, title: string, extra: HTMLElement | null = null): HTMLElement {
    const { devices } = this.app;
    const saved = devices.saved(kind);
    const found = devices.found.filter((d) => d.kind === kind && d.id !== saved?.id);
    const forget = () => { devices.forget(kind); void this.use(kind, null); };
    return h('section', { class: 'panel' },
      h('h2', {}, title),
      h('p', { class: `status ${devices.link[kind]}` },
        saved ? `${saved.name} over ${saved.via === 'ant' ? 'ANT+' : 'Bluetooth'}. ${linkText(this.app, kind)}.` : 'Nothing chosen yet.'),
      saved ? h('div', { class: 'row' },
        saved.via === 'ble' && devices.link[kind] !== 'live'
          ? h('button', { class: 'primary', onClick: () => void this.pairBle(kind) }, 'Connect') : null,
        h('button', { onClick: forget }, 'Forget')) : null,
      h('ul', { class: 'found' }, ...found.map((d) => h('li', {}, h('span', {}, `${d.name} (ANT+)`),
        h('button', { onClick: () => void this.use(kind, d) }, 'Use this one')))),
      this.blePicking === kind ? this.bleList()
        : h('button', { disabled: this.blePicking !== null, onClick: () => void this.pairBle(kind) }, 'Search Bluetooth'),
      extra);
  }

  private bleList(): HTMLElement {
    const pick = (d: Heard) => { this.picked = d.id; window.api.pickBle(d.id); };
    return h('div', {},
      h('ul', { class: 'found' }, ...this.bleFound.map((d) => h('li', {}, h('span', {}, `${d.name || 'Unnamed device'} (Bluetooth)`),
        h('button', { onClick: () => pick(d) }, 'Use this one')))),
      h('p', {}, 'Searching over Bluetooth…'),
      h('button', { onClick: () => window.api.pickBle('') }, 'Stop searching'));
  }

  private calibration(): HTMLElement {
    const { uncalibrated } = this.app.devices;
    return h('div', { class: 'calibrate' },
      h('button', { class: uncalibrated ? 'primary' : undefined, onClick: () => calibrate(this.app) }, 'Calibrate…'),
      h('p', { class: 'small' }, uncalibrated ? 'Your trainer asks to be calibrated.'
        : 'Do this now and then, after riding for ten minutes, so the power is right.'));
  }

  private async use(kind: Kind, d: SavedDevice | null): Promise<void> {
    const { devices, settings, save, render } = this.app;
    if (d?.via === 'ant') devices.forget(kind);
    await save({ devices: [...settings.devices.filter((x) => x.kind !== kind), ...(d ? [d] : [])] });
    devices.found = devices.found.filter((x) => x.kind !== kind);
    // Keep searching while the other device is still to be chosen.
    if (!devices.found.length && (d?.via === 'ant' || devices.antState.state !== 'scanning')) await devices.connectAnt();
    render();
  }

  private async pairBle(kind: Kind): Promise<void> {
    const { devices, render } = this.app;
    this.bleNote = '';
    this.bleFound = [];
    this.blePicking = kind;
    this.picked = '';
    devices.searching = true;
    window.api.pickBle(''); // ends a search for known devices
    render();
    try {
      await this.use(kind, await devices.connectBle(kind, () => this.picked));
    } catch (e) {
      const { name, message } = e as Error;
      this.bleNote = name === 'NotFoundError'
        ? 'No Bluetooth device was chosen. Check that Bluetooth is on and that no other app is using the device.'
        : `Could not connect over Bluetooth: ${message}`;
    }
    this.blePicking = null;
    devices.searching = false;
    render();
  }
}
