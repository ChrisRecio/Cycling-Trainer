import { EventEmitter } from 'node:events';
import type { DeviceKind } from '../../shared/api';
import { spinDownPage } from '../../shared/calibration';
import { CadencePages, PowerMeterPages } from '../../shared/cranks';
import { AntParser, encodeAnt, ID, type AntMessage } from '../../shared/antMessage';
import {
  decodeHeartRatePage, decodeTrainerPage, loadPage, sameLoad, userConfigPage, windResistancePage, type TrainerLoad,
} from '../../shared/fec';

/** A USB stick reduced to raw bytes, so tests can stand in for the hardware. */
export interface AntTransport {
  readonly driver: string;
  write(bytes: Uint8Array): Promise<void>;
  onData: (bytes: Uint8Array) => void;
  onLost: (reason: Error) => void;
  close(): Promise<void>;
}

export interface AntDevice { kind: DeviceKind; id: number }

const PROFILE: Record<DeviceKind, { type: number; period: number; channel: number }> = {
  trainer: { type: 17, period: 8192, channel: 0 },
  heartRate: { type: 120, period: 8070, channel: 1 },
  power: { type: 11, period: 8182, channel: 2 },
  cadence: { type: 122, period: 8102, channel: 3 },
};
const ANT_PLUS_KEY = [0xb9, 0xa5, 0x21, 0xfb, 0xbd, 0x72, 0xc3, 0x45];
const ANT_PLUS_RF = 57;
const NETWORK = 0;
const EVENT = { txCompleted: 5, txFailed: 6, rxFailGoToSearch: 8 };
const RESEND_MS = 2000; // the trainer drops its load if it stops hearing from us
const WEIGHT_MS = 10_000; // for a trainer that goes on asking for the weight
const SIGNAL_LOST_MS = 5000;

/** A slope and a target power replace each other, so only the newest of the two may be sent. */
const slot = (page: Uint8Array) => (page[0] === 0x31 ? 0x33 : page[0]);

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Speaks the ANT+ protocol on one USB stick.
 * Events: found(AntDevice), data(TrainerData | {hr}, kind), calibration(page), signal(kind, boolean), lost(Error)
 */
export class AntStick extends EventEmitter {
  private parser = new AntParser();
  private replies: { id: number; done: (code: number) => void }[] = [];
  private startup: (() => void) | null = null;
  private scanning = false;
  private seen = new Set<string>();
  private lastHeard: Partial<Record<DeviceKind, number>> = {};
  private live: Partial<Record<DeviceKind, boolean>> = {};
  private load: TrainerLoad = { grade: 0 };
  private air: number | undefined;
  private outbox: Uint8Array[] = [];
  private sending: Uint8Array | null = null;
  private sentAt = 0;
  private weightAt = 0;
  /** The trainer was out of reach, and may have forgotten everything. */
  private missed = false;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private beats = -1;
  private meter = new PowerMeterPages();
  private cranks = new CadencePages();
  /** A spin-down is under way, which a new load would break off. */
  private calibrating = false;
  private body = { riderKg: 75, bikeKg: 9 };
  private closed = false;

  constructor(private readonly transport: AntTransport) {
    super();
    transport.onData = (bytes) => { for (const m of this.parser.push(bytes)) this.handle(m); };
    transport.onLost = (reason) => { this.stopTicker(); if (!this.closed) this.emit('lost', reason); };
  }

  get driver(): string { return this.transport.driver; }

  /** Reset the stick and prepare the ANT+ network. */
  async init(): Promise<void> {
    this.stopTicker();
    this.scanning = false;
    this.outbox = [];
    this.sending = null;
    const started = new Promise<void>((r) => { this.startup = r; });
    await this.transport.write(encodeAnt(ID.reset, [0]));
    await Promise.race([started, delay(1000)]);
    await delay(100);
    await this.command(ID.networkKey, [NETWORK, ...ANT_PLUS_KEY]);
  }

  /** Report every trainer and sensor in range. */
  async scan(): Promise<void> {
    await this.init();
    this.seen.clear();
    await this.command(ID.assign, [0, 0x00, NETWORK]);
    await this.command(ID.channelId, [0, 0, 0, 0, 0]);
    await this.command(ID.frequency, [0, ANT_PLUS_RF]);
    await this.command(ID.extended, [0, 1]);
    this.scanning = true;
    await this.command(ID.openScan, [0]);
  }

  /** Follow the chosen devices. */
  async connect(devices: AntDevice[], body: { riderKg: number; bikeKg: number }): Promise<void> {
    await this.init();
    this.body = body;
    this.beats = -1;
    this.meter = new PowerMeterPages();
    this.cranks = new CadencePages();
    this.calibrating = false;
    this.missed = false;
    this.lastHeard = {};
    this.live = {};
    for (const { kind, id } of devices) {
      const { type, period, channel } = PROFILE[kind];
      await this.command(ID.assign, [channel, 0x00, NETWORK]);
      // Transmission type 0 matches any; device numbers above 65535 only use their low 16 bits here.
      await this.command(ID.channelId, [channel, id & 0xff, (id >> 8) & 0xff, type, 0]);
      await this.command(ID.period, [channel, period & 0xff, period >> 8]);
      await this.command(ID.frequency, [channel, ANT_PLUS_RF]);
      await this.command(ID.searchTimeout, [channel, 0xff]);
      await this.command(ID.open, [channel]);
    }
    this.ticker = setInterval(() => this.tick(), 250);
  }

  setBody(body: { riderKg: number; bikeKg: number }): void {
    this.body = body;
    this.sendWeight();
  }

  private sendWeight(): void {
    this.weightAt = Date.now();
    this.queue(userConfigPage(this.body.riderKg, this.body.bikeKg));
  }

  /** Tell the trainer all it needs to know. */
  private sendAll(): void {
    this.sendWeight();
    this.queue(windResistancePage(this.air));
    this.queue(loadPage(this.load));
  }

  setLoad(load: TrainerLoad): void {
    if (sameLoad(load, this.load)) return;
    const { air } = this;
    if ('grade' in load && load.air !== undefined) this.air = load.air;
    this.load = load;
    if (this.air !== air) this.queue(windResistancePage(this.air));
    this.queue(loadPage(load));
  }

  calibrate(on: boolean): void {
    this.calibrating = false;
    if (on) {
      this.outbox = this.outbox.filter((p) => slot(p) !== 0x33);
      this.queue(spinDownPage());
    }
    this.calibrating = on;
    if (!on) this.sendAll(); // it may have come back, or changed, in the meantime
  }

  async close(): Promise<void> {
    this.closed = true;
    this.stopTicker();
    await this.transport.write(encodeAnt(ID.reset, [0])).catch(() => {});
    await this.transport.close();
  }

  private stopTicker(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  private tick(): void {
    const now = Date.now();
    for (const kind of Object.keys(this.live) as DeviceKind[]) {
      if (this.live[kind] && now - (this.lastHeard[kind] ?? 0) > SIGNAL_LOST_MS) {
        this.live[kind] = false;
        this.emit('signal', kind, false);
      }
    }
    if (!this.live.trainer) return;
    if (this.sending && now - this.sentAt > 1500) this.again(); // no answer from the stick
    if (now - this.sentAt > RESEND_MS && !this.calibrating) this.queue(loadPage(this.load));
    this.flush();
  }

  private queue(page: Uint8Array): void {
    if (!this.live.trainer || this.calibrating) return; // the current load is sent as soon as the trainer appears
    this.outbox = this.outbox.filter((p) => slot(p) !== slot(page));
    this.outbox.push(page);
    this.flush();
  }

  /** Put the page being sent back in line, unless a newer one of the same kind is waiting. */
  private again(): void {
    const page = this.sending;
    this.sending = null;
    if (page && !this.outbox.some((p) => slot(p) === slot(page))) this.outbox.unshift(page);
  }

  private flush(): void {
    if (this.sending || !this.outbox.length) return;
    this.sending = this.outbox.shift()!;
    this.sentAt = Date.now();
    this.transport.write(encodeAnt(ID.acknowledged, [PROFILE.trainer.channel, ...this.sending]))
      .catch((e: Error) => this.transport.onLost(e));
  }

  private async command(id: number, data: number[]): Promise<void> {
    let entry!: { id: number; done: (code: number) => void };
    const reply = new Promise<number>((done) => { entry = { id, done }; this.replies.push(entry); });
    await this.transport.write(encodeAnt(id, data));
    const code = await Promise.race([reply, delay(1000).then(() => -1)]);
    this.replies = this.replies.filter((r) => r !== entry);
    if (code !== 0) {
      throw new Error(code < 0
        ? 'The ANT+ stick did not answer. Close other cycling programs, unplug the stick and plug it back in.'
        : `The ANT+ stick refused a command (0x${id.toString(16)}, code ${code}).`);
    }
  }

  private handle({ id, data }: AntMessage): void {
    if (id === ID.startup) { this.startup?.(); this.startup = null; return; }
    if (id === ID.event) return this.handleEvent(data);
    if (id !== ID.broadcast && id !== ID.acknowledged) return;
    const page = data.subarray(1, 9);
    if (page.length < 8) return;
    if (this.scanning) return this.reportFound(data);
    const kind = (Object.keys(PROFILE) as DeviceKind[]).find((k) => PROFILE[k].channel === (data[0] & 0x1f));
    if (kind) this.handlePage(kind, page);
  }

  /** The stick's answers, and what became of the messages it sent to the trainer. */
  private handleEvent([channel, about, code]: Uint8Array): void {
    if (about === ID.acknowledged) {
      if (code !== 0) this.again(); // refused, because the trainer is out of reach or the radio busy: the next tick tries again
      return;
    }
    if (about !== 1) { this.replies.find((r) => r.id === about)?.done(code); return; }
    if (channel !== PROFILE.trainer.channel) return;
    if (code === EVENT.rxFailGoToSearch) this.missed = true;
    if (!this.sending || (code !== EVENT.txCompleted && code !== EVENT.txFailed)) return;
    if (code === EVENT.txFailed) this.again();
    else this.sending = null;
    this.flush();
  }

  private handlePage(kind: DeviceKind, page: Uint8Array): void {
    if (kind === 'heartRate') {
      // A monitor that has lost the pulse repeats its last rate for ever. Only a new beat is news.
      const { beats } = decodeHeartRatePage(page);
      if (beats === this.beats) return;
      this.beats = beats;
    }
    this.lastHeard[kind] = Date.now();
    if (!this.live[kind]) {
      this.live[kind] = true;
      this.emit('signal', kind, true);
      if (kind === 'trainer') this.missed = true;
    }
    if (kind === 'trainer') return this.handleTrainer(page);
    if (kind === 'heartRate') {
      const { hr } = decodeHeartRatePage(page);
      if (hr > 0) this.emit('data', { hr }, kind);
      return;
    }
    const d = (kind === 'power' ? this.meter : this.cranks).read(page, Date.now() / 1000);
    if (d) this.emit('data', d, kind);
  }

  private handleTrainer(page: Uint8Array): void {
    if (this.missed) { this.missed = false; this.sendAll(); }
    if (page[0] === 0x01 || page[0] === 0x02) this.emit('calibration', page);
    const d = decodeTrainerPage(page);
    if (d?.weightless && Date.now() - this.weightAt > WEIGHT_MS) this.sendWeight();
    if (d) this.emit('data', d, 'trainer');
  }

  private reportFound(data: Uint8Array): void {
    if (data.length < 14 || !(data[9] & 0x80)) return;
    const id = data[10] | (data[11] << 8);
    const type = data[12] & 0x7f;
    const kind = (Object.keys(PROFILE) as DeviceKind[]).find((k) => PROFILE[k].type === type);
    if (!kind || this.seen.has(`${kind}${id}`)) return;
    this.seen.add(`${kind}${id}`);
    this.emit('found', { kind, id } satisfies AntDevice);
  }
}
