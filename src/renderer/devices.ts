import { UUID, FTMS_REQUEST_CONTROL, FTMS_START, decodeHeartRate, decodeIndoorBike, ftmsLoad, tacxFrame } from '../shared/ble';
import { AntParser, ID } from '../shared/antMessage';
import { decodeTrainerPage, loadPage, sameLoad, userConfigPage, windResistancePage, type TrainerData,
  type TrainerLoad } from '../shared/fec';
import { DEVICE_KINDS, DEVICE_NAMES, type AntEvent, type DeviceKind as Kind, type SavedDevice, type Settings } from '../shared/api';
import { Calibration, FTMS_NO_CONTROL, FTMS_SPIN_DOWN, spinDownPage } from '../shared/calibration';
import { CrankCounter, decodeCyclingPower, decodeSpeedCadence } from '../shared/cranks';
import type { RiderInput } from '../shared/session';

export type Link = 'none' | 'searching' | 'live' | 'lost';

const STALE_MS = 4000;
const ANSWER_MS = 1000; // for a fitness machine to answer a command

/** Live sensor values from ANT+ and Bluetooth, and the slope or power sent back to the trainer. */
export class Devices {
  readonly link: Record<Kind, Link> = { trainer: 'none', heartRate: 'none', power: 'none', cadence: 'none' };
  antState: Extract<AntEvent, { type: 'status' }> = { type: 'status', state: 'off' };
  found: SavedDevice[] = [];
  onChange: () => void = () => {};
  /** The newest of each value from each device, with when it came. */
  private readonly heard = new Map<string, { value: number; at: number }>();
  /** The trainer asks to be calibrated. */
  uncalibrated = false;
  calibration: Calibration | null = null;
  private ble: Partial<Record<Kind, BleLink>> = {};
  private load: TrainerLoad = { grade: 0 };

  constructor(private settings: Settings) {
    window.api.onAnt((e) => this.onAnt(e));
  }

  setSettings(s: Settings): void {
    this.settings = s;
    this.ble.trainer?.setBody(s);
  }

  saved(kind: Kind): SavedDevice | undefined { return this.settings.devices.find((d) => d.kind === kind); }

  /** Latest values; anything not refreshed recently reads as zero. */
  read(now = performance.now()): RiderInput {
    const power = this.newest(now, 'power', 'power', 'trainer');
    return {
      power: power ?? 0, cadence: this.newest(now, 'cadence', 'cadence', 'power', 'trainer') ?? 0,
      hr: this.newest(now, 'hr', 'heartRate') ?? 0, lost: power === null,
    };
  }

  /** From the first of these devices that is still sending it. */
  private newest(now: number, value: 'power' | 'cadence' | 'hr' | 'speed', ...from: Kind[]): number | null {
    for (const kind of from) {
      const h = this.heard.get(`${kind}/${value}`);
      if (h && now - h.at < STALE_MS) return h.value;
    }
    return null;
  }

  /** Speed of the trainer's own wheel in m/s. */
  get wheelSpeed(): number { return this.newest(performance.now(), 'speed', 'trainer') ?? 0; }

  /** Start a spin-down. `calibration` follows it; call `endCalibration` when done with it. */
  async calibrate(): Promise<void> {
    this.calibration = new Calibration(performance.now() / 1000);
    if (this.saved('trainer')?.via === 'ant') await window.api.calibrateAnt(true);
    else await this.ble.trainer?.calibrate(this.calibration);
  }

  async endCalibration(): Promise<void> {
    if (this.calibration?.step === 'done') this.uncalibrated = false;
    this.calibration = null;
    if (this.saved('trainer')?.via === 'ant') await window.api.calibrateAnt(false);
    else await this.ble.trainer?.calibrate(null);
  }

  /** Why nothing is heard from the trainer, for the ride screen. */
  get trouble(): string {
    if (this.saved('trainer')?.via === 'ant' && this.antState.state === 'error') return `${this.antState.message} Your ride waits.`;
    return 'No signal from the trainer. Your ride waits. Turn the pedals to wake it.';
  }

  setLoad(load: TrainerLoad): void {
    this.load = load;
    window.api.setLoad(load);
    this.ble.trainer?.setLoad(load);
  }

  /** Start following saved ANT+ devices. */
  async connectAnt(): Promise<void> {
    for (const kind of DEVICE_KINDS) {
      const d = this.saved(kind);
      if (!d) this.link[kind] = 'none';
      else if (d.via === 'ant') this.link[kind] = 'searching'; // the stick starts afresh
      else if (!this.ble[kind]) this.link[kind] = 'searching';
    }
    this.onChange();
    void this.followBle();
    await window.api.antConnect();
  }

  async scanAnt(): Promise<void> {
    this.found = [];
    for (const kind of DEVICE_KINDS) {
      if (this.saved(kind)?.via === 'ant') this.link[kind] = 'searching'; // nothing is followed during a search
    }
    await window.api.antScan();
  }

  private following = false;
  /** A search the rider started comes first. */
  searching = false;

  /** Keep looking for saved Bluetooth devices until each has been found once. After that, its link reconnects itself. */
  private async followBle(): Promise<void> {
    if (this.following) return;
    this.following = true;
    const missing = () => DEVICE_KINDS.filter((k) => this.saved(k)?.via === 'ble' && !this.ble[k]);
    while (missing().length) {
      for (const kind of missing()) {
        const d = this.saved(kind);
        if (this.searching || !d) continue;
        await window.api.bleReconnect(kind, d.id, d.name).catch(() => {});
        if (!this.ble[kind] && this.link[kind] !== 'none') this.link[kind] = 'searching';
        this.onChange();
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
    this.following = false;
  }

  /** Must be called from a click: Chromium requires one before it opens Bluetooth. `id` is what the search called the device. */
  async connectBle(kind: Kind, id: () => string): Promise<SavedDevice> {
    const device = await navigator.bluetooth.requestDevice(kind === 'trainer'
      ? { filters: [{ services: [UUID.ftms] }, { services: [UUID.tacxFec] }, { namePrefix: 'Tacx' }],
        optionalServices: [UUID.ftms, UUID.tacxFec] }
      : { filters: [{ services: [{ heartRate: UUID.heartRate, power: UUID.power, cadence: UUID.speedCadence }[kind]] }] });
    this.ble[kind]?.close();
    const link = new BleLink(kind, device, this.settings,
      (d) => this.take(kind, d),
      (l) => { this.link[kind] = l; this.onChange(); });
    this.ble[kind] = link;
    this.link[kind] = 'searching';
    this.onChange();
    try {
      await link.open();
      link.setLoad(this.load);
    } catch (e) {
      link.close();
      delete this.ble[kind];
      this.link[kind] = 'lost';
      this.onChange();
      throw e;
    }
    return { kind, via: 'ble', id: id() || device.id, name: device.name ?? DEVICE_NAMES[kind] };
  }

  forget(kind: Kind): void {
    this.ble[kind]?.close();
    delete this.ble[kind];
    this.link[kind] = 'none';
    for (const k of [...this.heard.keys()]) if (k.startsWith(`${kind}/`)) this.heard.delete(k);
  }

  private take(kind: Kind, d: TrainerData): void {
    const at = performance.now();
    for (const k of ['power', 'cadence', 'hr', 'speed'] as const) if (d[k] !== undefined) this.heard.set(`${kind}/${k}`,
      { value: d[k], at });
    if (d.uncalibrated !== undefined && d.uncalibrated !== this.uncalibrated) { this.uncalibrated = d.uncalibrated; this.onChange(); }
  }

  private onAnt(e: AntEvent): void {
    if (e.type === 'data') { this.take(e.kind, e.data); return; }
    if (e.type === 'calibration') { this.calibration?.page(Uint8Array.from(e.page)); return; }
    if (e.type === 'found' && !this.found.some((d) => d.kind === e.device.kind && d.id === e.device.id)) this.found.push(e.device);
    if (e.type === 'status') this.antState = e;
    if (e.type === 'signal' && this.saved(e.kind)?.via === 'ant') this.link[e.kind] = e.live ? 'live' : 'lost';
    this.onChange();
  }
}

type Body = Pick<Settings, 'riderKg' | 'bikeKg'>;

class BleLink {
  private closed = false;
  private reconnecting = false;
  private write: ((bytes: Uint8Array) => Promise<void>) | null = null;
  private encode: (l: TrainerLoad) => Uint8Array[] = (l) => [ftmsLoad(l)];
  private pending: Uint8Array[] | null = null;
  private busy = false;
  private load: TrainerLoad = { grade: 0 };
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private calibration: Calibration | null = null;
  private spinDown: Uint8Array = FTMS_SPIN_DOWN;
  /** Sent once before the next load. Only Tacx's own service can be told the weight. */
  private weight: Uint8Array | null = null;
  private weigh: ((b: Body) => Uint8Array) | null = null;
  private weighedAt = 0;

  constructor(
    private readonly kind: Kind, private readonly device: BluetoothDevice, private body: Body,
    private readonly onData: (d: TrainerData) => void, private readonly onLink: (l: Link) => void,
  ) {
    device.addEventListener('gattserverdisconnected', this.dropped);
  }

  async open(): Promise<void> {
    this.write = null;
    const gatt = await this.device.gatt!.connect();
    if (this.kind === 'heartRate') {
      const service = await gatt.getPrimaryService(UUID.heartRate);
      await listen(await service.getCharacteristic(UUID.heartRateMeasurement), (v) => {
        const hr = decodeHeartRate(v);
        if (hr !== null) this.onData({ hr });
      });
    } else if (this.kind === 'power' || this.kind === 'cadence') {
      const meter = this.kind === 'power';
      const service = await gatt.getPrimaryService(meter ? UUID.power : UUID.speedCadence);
      const cranks = new CrankCounter();
      await listen(await service.getCharacteristic(meter ? UUID.powerMeasurement : UUID.speedCadenceMeasurement), (v) => {
        const d = (meter ? decodeCyclingPower : decodeSpeedCadence)(v, cranks, performance.now() / 1000);
        if (d) this.onData(d);
      });
    } else {
      const ftms = await gatt.getPrimaryService(UUID.ftms).catch(() => null);
      if (ftms) await this.openFtms(ftms);
      else await this.openTacx(await gatt.getPrimaryService(UUID.tacxFec));
      this.keepAlive ??= setInterval(() => { if (!this.calibration) this.sendLoad(); else if (!this.calibration.over) void this.pump(); },
        2000);
      this.sendLoad();
    }
    this.onLink('live');
  }

  private async openFtms(service: BluetoothRemoteGATTService): Promise<void> {
    await listen(await service.getCharacteristic(UUID.indoorBikeData), (v) => this.onData(decodeIndoorBike(v)));
    const control = await service.getCharacteristic(UUID.controlPoint);
    let answered: ((op: number, result: number) => void) | null = null;
    let answers = true; // some machines carry commands out without ever answering
    let inControl = false;
    await listen(control, (v) => { // the trainer refuses commands unless its replies are being listened to
      if (v.byteLength >= 3 && v.getUint8(0) === 0x80) { answers = true; answered?.(v.getUint8(1), v.getUint8(2)); }
      this.calibration?.controlReply(v);
    });
    const status = await service.getCharacteristic(UUID.machineStatus).catch(() => null);
    if (status) {
      await listen(status, (v) => {
        if (v.getUint8(0) === 0xff || v.getUint8(0) === 0x01) inControl = false; // taken away, or the trainer was reset
        this.calibration?.status(v);
      }).catch(() => {});
    }
    /** The next command has to wait until this one is answered. */
    const command = async (b: Uint8Array): Promise<number | null> => {
      const answer = new Promise<number>((done) => { answered = (op, result) => { if (op === b[0]) done(result); }; });
      await control.writeValueWithResponse(b as Uint8Array<ArrayBuffer>);
      if (!answers) return null;
      const result = await Promise.race([answer, new Promise<null>((r) => { setTimeout(() => r(null), ANSWER_MS); })]);
      if (result === null) answers = false;
      return result;
    };
    const takeControl = async () => {
      await command(FTMS_REQUEST_CONTROL);
      await command(FTMS_START);
      inControl = true;
    };
    this.encode = (l) => [ftmsLoad(l)];
    this.spinDown = FTMS_SPIN_DOWN;
    this.weigh = null;
    await takeControl();
    this.write = async (b) => {
      if (!inControl) await takeControl();
      if (await command(b) !== FTMS_NO_CONTROL) return;
      await takeControl();
      if (await command(b) === FTMS_NO_CONTROL) throw new Error('The trainer does not take commands.');
    };
  }

  private async openTacx(service: BluetoothRemoteGATTService): Promise<void> {
    const parser = new AntParser();
    await listen(await service.getCharacteristic(UUID.tacxFecNotify), (v) => {
      for (const m of parser.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))) {
        if (m.id !== ID.broadcast && m.id !== ID.acknowledged) continue;
        const page = m.data.subarray(1, 9);
        this.calibration?.page(page);
        const d = decodeTrainerPage(page);
        if (d?.weightless && performance.now() - this.weighedAt > 10_000) this.setBody(this.body);
        if (d) this.onData(d);
      }
    });
    this.spinDown = tacxFrame(spinDownPage());
    const tx = await service.getCharacteristic(UUID.tacxFecWrite);
    this.encode = (l) => [...('grade' in l ? [windResistancePage(l.air)] : []), loadPage(l)].map(tacxFrame);
    const write = (b: Uint8Array) => tx.writeValue(b as Uint8Array<ArrayBuffer>);
    this.weigh = (b) => tacxFrame(userConfigPage(b.riderKg, b.bikeKg));
    this.setBody(this.body);
    this.write = write;
  }

  setBody(body: Body): void {
    this.body = body;
    this.weight = this.weigh?.(body) ?? null;
    this.weighedAt = performance.now();
    if (this.weight && !this.calibration) this.sendLoad();
  }

  setLoad(l: TrainerLoad): void {
    if (sameLoad(l, this.load)) return;
    this.load = l;
    this.sendLoad();
  }

  /** Nothing else may be sent during a spin-down, because a new load breaks it off. */
  async calibrate(c: Calibration | null): Promise<void> {
    this.calibration = c;
    if (!c) { this.sendLoad(); return; }
    this.pending = [this.spinDown];
    await this.pump();
  }

  private sendLoad(): void {
    if (this.calibration) return;
    this.pending = this.encode(this.load);
    void this.pump();
  }

  /** Bluetooth allows one write at a time, and only the newest load matters. */
  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    while (this.pending && this.write) {
      const next = this.pending;
      this.pending = null;
      const { weight } = this;
      try {
        if (weight && next[0] !== this.spinDown) {
          await this.write(weight);
          if (this.weight === weight) this.weight = null;
        }
        for (const b of next) await this.write(b);
      } catch { this.pending ??= next; break; } // the keep-alive sends it again
    }
    this.busy = false;
  }

  private dropped = (): void => {
    if (this.closed) return;
    this.write = null;
    this.onLink('lost');
    void this.reconnect();
  };

  private async reconnect(): Promise<void> {
    if (this.reconnecting) return;
    this.reconnecting = true;
    while (!this.closed) {
      await new Promise((r) => setTimeout(r, 3000));
      if (this.closed) break;
      try { await this.open(); break; } catch { /* still out of range */ }
    }
    this.reconnecting = false;
  }

  close(): void {
    this.closed = true;
    if (this.keepAlive) clearInterval(this.keepAlive);
    this.device.removeEventListener('gattserverdisconnected', this.dropped);
    this.device.gatt?.disconnect();
  }
}

async function listen(c: BluetoothRemoteGATTCharacteristic, fn: (v: DataView) => void): Promise<void> {
  c.addEventListener('characteristicvaluechanged', () => { if (c.value) fn(c.value); });
  await c.startNotifications();
}
