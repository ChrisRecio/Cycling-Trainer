import { DEVICE_KINDS, DEVICE_NAMES, type AntEvent, type DeviceKind, type Settings } from '../../shared/api';
import type { TrainerData, TrainerLoad } from '../../shared/fec';
import { AntStick, type AntDevice, type AntTransport } from './stick';

export type AntMode = 'off' | 'scan' | 'connect';

const RETRY_MS = 4000;
const label = (d: AntDevice) => `${DEVICE_NAMES[d.kind]} ${d.id}`;

/** Keeps the ANT+ stick searching or following the saved devices, and starts again when the stick is lost. */
export class AntLink {
  private stick: AntStick | null = null;
  private wanted: AntMode = 'off';
  private retry: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly open: () => Promise<AntTransport>, private readonly settings: () => Settings,
    private readonly send: (e: AntEvent) => void,
  ) {}

  /** Requests run one at a time, because the stick can only follow one conversation. */
  mode(mode: AntMode): Promise<void> {
    this.wanted = mode;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.queue = this.queue.then(() => this.apply(mode));
    return this.queue;
  }

  setBody(body: { riderKg: number; bikeKg: number }): void { this.stick?.setBody(body); }
  setLoad(load: TrainerLoad): void { this.stick?.setLoad(load); }
  calibrate(on: boolean): void { this.stick?.calibrate(on); }

  private async apply(mode: AntMode): Promise<void> {
    if (mode !== this.wanted) return; // a newer request replaced this one
    const devices = this.settings().devices.filter((d) => d.via === 'ant');
    if (mode === 'off' || (mode === 'connect' && !devices.length)) {
      await this.drop();
      this.send({ type: 'status', state: 'off' });
      return;
    }
    try {
      this.stick ??= this.follow(new AntStick(await this.open()));
      if (mode === 'scan') await this.stick.scan();
      else {
        const { riderKg, bikeKg } = this.settings();
        await this.stick.connect(devices.map((d) => ({ kind: d.kind, id: Number(d.id) })), { riderKg, bikeKg });
      }
      this.send({ type: 'status', state: mode === 'scan' ? 'scanning' : 'connected' });
    } catch (e) {
      await this.drop();
      this.fail(e as Error);
    }
  }

  private follow(mine: AntStick): AntStick {
    const { send } = this;
    mine.on('found', (d: AntDevice) => send({ type: 'found', device: { kind: d.kind, via: 'ant', id: String(d.id), name: label(d) } }));
    mine.on('data', (data: TrainerData, kind: DeviceKind) => send({ type: 'data', kind, data }));
    mine.on('calibration', (page: Uint8Array) => send({ type: 'calibration', page: [...page] }));
    mine.on('signal', (kind: DeviceKind, live: boolean) => send({ type: 'signal', kind, live }));
    mine.on('lost', (e: Error) => {
      if (this.stick !== mine) return;
      void this.drop();
      this.fail(e);
    });
    return mine;
  }

  private async drop(): Promise<void> {
    const { stick } = this;
    this.stick = null;
    await stick?.close().catch(() => {});
  }

  private fail(e: Error): void {
    for (const kind of DEVICE_KINDS) this.send({ type: 'signal', kind, live: false });
    this.send({ type: 'status', state: 'error', message: e.message });
    const mode = this.wanted;
    if (mode !== 'off' && !this.retry) this.retry = setTimeout(() => { this.retry = null; void this.mode(mode); }, RETRY_MS);
  }
}
