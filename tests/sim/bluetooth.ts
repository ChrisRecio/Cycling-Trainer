/**
 * A pretend Bluetooth radio with a Flux 2 in range, as the page sees it through `navigator.bluetooth`.
 *
 * Follows the Fitness Machine Service 1.0: an app has to listen to the control point, ask for control and wait for
 * each answer (an indication) before its next command. A command sent sooner is refused with "Procedure Already in
 * Progress", one without control is answered with "Control Not Permitted", and control ends with the connection.
 * Tacx's own service carries whole ANT messages with FE-C pages.
 * ASSUMED: the time each step takes, and how strictly the real trainer keeps to these rules.
 */
import { AntParser, encodeAnt, ID } from '../../src/shared/antMessage';
import { UUID } from '../../src/shared/ble';
import { ASSUMED, type Flux2 } from './flux2';

const WRITE_MS = 30;
const ANSWER_MS = 60;
const RESULT = { ok: 1, unknown: 2, invalid: 3, failed: 4, noControl: 5 };
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const uuid = (u: string | number) => String(u);

class Characteristic extends EventTarget {
  value: DataView | undefined;
  listening = false;
  private busy = false;
  constructor(readonly device: SimBleDevice, private readonly session: number, private readonly onWrite: ((b: Uint8Array) => void) | null = null) { super(); }

  private check(): void {
    if (!this.device.gatt.connected || this.session !== this.device.session) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
  }
  async startNotifications(): Promise<this> { this.check(); await wait(WRITE_MS); this.check(); this.listening = true; return this; }
  writeValueWithResponse(b: Uint8Array): Promise<void> { return this.send(b); }
  writeValue(b: Uint8Array): Promise<void> { return this.send(b); }

  private async send(b: Uint8Array): Promise<void> {
    this.check();
    if (this.busy) throw new DOMException('GATT operation already in progress.', 'NetworkError');
    this.busy = true;
    const bytes = Uint8Array.from(b);
    try {
      await wait(WRITE_MS);
      this.check();
      if (this.device.failWrites > 0) { this.device.failWrites--; throw new DOMException('GATT operation failed for unknown reason.', 'NotSupportedError'); }
      this.onWrite?.(bytes);
    } finally { this.busy = false; }
  }
  notify(bytes: ArrayLike<number>): void {
    if (!this.listening || !this.device.gatt.connected || this.session !== this.device.session) return;
    this.value = new DataView(Uint8Array.from(bytes).buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

export interface BleOptions {
  service: 'ftms' | 'tacx';
  /** Never answers on the control point, as some machines do. */
  silent?: boolean;
  /** Knows no spin-down over Bluetooth. */
  noSpinDown?: boolean;
}

export class SimBleDevice extends EventTarget {
  readonly id = 'page-id';
  readonly name = 'Tacx Flux-2 41234';
  session = 0;
  inRange = true;
  /** Writes that will still fail. */
  failWrites = 0;
  /** Commands that came too soon. */
  tooSoon = 0;
  readonly results: number[][] = [];
  private control = false;
  private answering = false;
  private services = new Map<string, Map<string, Characteristic>>();
  private readonly timer: ReturnType<typeof setInterval>;

  readonly gatt = {
    connected: false,
    connect: async () => {
      await wait(200);
      if (!this.inRange || !this.trainer.on) throw new DOMException('Bluetooth Device is no longer in range.', 'NetworkError');
      if (!this.gatt.connected) { this.gatt.connected = true; this.session++; this.build(); }
      return this.gatt;
    },
    disconnect: () => this.drop(),
    getPrimaryService: async (u: string | number) => {
      await wait(WRITE_MS);
      const found = this.services.get(uuid(u));
      if (!this.gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
      if (!found) throw new DOMException('No Services matching UUID found in Device.', 'NotFoundError');
      return {
        getCharacteristic: async (c: string | number) => {
          await wait(5);
          const ch = found.get(uuid(c));
          if (!ch) throw new DOMException('No Characteristics matching UUID found in Service.', 'NotFoundError');
          return ch;
        },
      };
    },
  };

  constructor(readonly trainer: Flux2, private readonly options: BleOptions) {
    super();
    this.timer = setInterval(() => { if (this.gatt.connected && !trainer.on) this.drop(); this.broadcast(); }, 250);
    trainer.onSpinDown = (s) => {
      if (s !== 'faster') this.at(UUID.ftms, UUID.machineStatus)?.notify([0x14, { coast: 4, done: 2, failed: 3 }[s]]);
    };
  }
  stop(): void { clearInterval(this.timer); }

  /** The connection breaks. */
  drop(): void {
    if (!this.gatt.connected) return;
    this.gatt.connected = false;
    this.control = this.answering = false;
    this.dispatchEvent(new Event('gattserverdisconnected'));
  }
  /** Something else takes the trainer over. */
  loseControl(): void { this.control = false; this.at(UUID.ftms, UUID.machineStatus)?.notify([0xff]); }

  private at(s: string | number, c: string | number): Characteristic | undefined { return this.services.get(uuid(s))?.get(uuid(c)); }

  private build(): void {
    const make = (onWrite: ((b: Uint8Array) => void) | null = null) => new Characteristic(this, this.session, onWrite);
    const parser = new AntParser();
    this.services = this.options.service === 'ftms'
      ? new Map([[uuid(UUID.ftms), new Map([[uuid(UUID.indoorBikeData), make()], [uuid(UUID.machineStatus), make()], [uuid(UUID.controlPoint), make((b) => this.command(b))]])]])
      : new Map([[uuid(UUID.tacxFec), new Map([[uuid(UUID.tacxFecNotify), make()], [uuid(UUID.tacxFecWrite), make((b) => {
        for (const m of parser.push(b)) if (m.id === ID.acknowledged && m.data[0] === 5) this.trainer.take(m.data.subarray(1, 9));
      })]])]]);
  }

  private broadcast(): void {
    const { trainer } = this;
    if (!this.gatt.connected) return;
    if (this.options.service === 'tacx') {
      // Bluetooth's smallest packets hold 20 bytes, more than one message.
      this.at(UUID.tacxFec, UUID.tacxFecNotify)?.notify(encodeAnt(ID.broadcast, [5, ...trainer.page()]));
      return;
    }
    const speed = Math.round(trainer.speed * 360);
    const cadence = Math.round(trainer.cadence * 2);
    this.at(UUID.ftms, UUID.indoorBikeData)?.notify([0x44, 0, speed & 0xff, speed >> 8, cadence & 0xff, cadence >> 8, trainer.watts & 0xff, trainer.watts >> 8]);
  }

  private command(b: Uint8Array): void {
    const point = this.at(UUID.ftms, UUID.controlPoint)!;
    if (!point.listening) throw new DOMException('GATT Error: Client Characteristic Configuration Descriptor improperly configured.', 'NotSupportedError');
    if (this.answering) { this.tooSoon++; throw new DOMException('GATT Error: Procedure already in progress.', 'NotSupportedError'); }
    const [result, ...more] = this.run(b);
    this.results.push([b[0], result]);
    if (this.options.silent) return;
    this.answering = true;
    const { session } = this;
    setTimeout(() => {
      if (session !== this.session) return;
      this.answering = false;
      point.notify([0x80, b[0], result, ...more]);
    }, ANSWER_MS);
  }

  private run(b: Uint8Array): number[] {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const { trainer } = this;
    if (b[0] === 0x00) { this.control = true; return [RESULT.ok]; }
    if (![0x01, 0x05, 0x07, 0x11, 0x13].includes(b[0])) return [RESULT.unknown];
    if (!this.control) return [RESULT.noControl];
    if (b[0] === 0x05) {
      const watts = v.getInt16(1, true);
      if (watts < 0 || watts > 2000) return [RESULT.invalid];
      trainer.setTarget({ watts });
    } else if (b[0] === 0x11) {
      trainer.setTarget({ grade: v.getInt16(3, true) / 100, crr: v.getUint8(5) / 1e4, air: v.getUint8(6) / 100 });
    } else if (b[0] === 0x13) {
      if (this.options.noSpinDown) return [RESULT.unknown];
      if (b[1] === 1) trainer.startSpinDown();
      const goal = Math.round(ASSUMED.spinDownSpeed * 360);
      return [RESULT.ok, (goal - 100) & 0xff, (goal - 100) >> 8, goal & 0xff, goal >> 8];
    }
    return [RESULT.ok];
  }
}
