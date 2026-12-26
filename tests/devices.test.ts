import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AntStick, type AntDevice, type AntTransport } from '../src/main/ant/stick';
import { loadLibusb0, openLibusb0 } from '../src/main/ant/usb';
import { AntParser, encodeAnt, ID } from '../src/shared/antMessage';
import { decodeHeartRate, decodeIndoorBike, ftmsLoad, ftmsSimulation, tacxFrame } from '../src/shared/ble';
import { decodeTrainerPage, targetPowerPage, trackResistancePage, userConfigPage, type TrainerData } from '../src/shared/fec';

/** Behaves like an ANT+ stick with a trainer (channel 0) and a heart rate strap (channel 1) in range. */
class FakeStick implements AntTransport {
  readonly driver = 'fake';
  onData: (b: Uint8Array) => void = () => {};
  onLost: (e: Error) => void = () => {};
  sent: { id: number; data: Uint8Array }[] = [];
  failNext = 0;
  mute = false;
  private parser = new AntParser();

  async write(bytes: Uint8Array): Promise<void> {
    for (const m of this.parser.push(bytes)) {
      this.sent.push(m);
      if (this.mute) continue;
      queueMicrotask(() => {
        if (m.id === ID.reset) this.reply(ID.startup, [0]);
        else if (m.id === ID.acknowledged) this.reply(ID.event, [m.data[0], 1, this.failNext-- > 0 ? 6 : 5]);
        else this.reply(ID.event, [m.data[0], m.id, 0]);
      });
    }
  }
  reply(id: number, data: number[]): void {
    const b = encodeAnt(id, data);
    this.onData(b.subarray(0, 3)); // USB reads can split a message
    this.onData(b.subarray(3));
  }
  page(channel: number, page: number[], ext: number[] = []): void { this.reply(ID.broadcast, [channel, ...page, ...ext]); }
  async close(): Promise<void> {}
  pages(number: number): Uint8Array[] {
    return this.sent.filter((m) => m.id === ID.acknowledged && m.data[1] === number).map((m) => m.data.subarray(1));
  }
}

const TRAINER_PAGE = [0x19, 1, 88, 0, 0, 0xfa, 0x10, 0x20]; // 88 rpm, 250 W
const HR_PAGE = [4, 0, 0, 0, 0, 0, 1, 143];
const gradeOf = (p: Uint8Array) => (p[5] | (p[6] << 8)) / 100 - 200;
const body = { riderKg: 75, bikeKg: 9 };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe('ANT+ stick', () => {
  let stick: AntStick;
  afterEach(() => stick.close());

  it('finds a trainer and a heart rate monitor by scanning', async () => {
    const usb = new FakeStick();
    stick = new AntStick(usb);
    const found: AntDevice[] = [];
    stick.on('found', (d) => found.push(d));
    await stick.scan();
    const ext = (type: number, id: number) => [0x80, id & 0xff, id >> 8, type, 5];
    usb.page(0, TRAINER_PAGE, ext(17, 41234));
    usb.page(0, TRAINER_PAGE, ext(17, 41234));
    usb.page(0, HR_PAGE, ext(120, 777));
    usb.page(0, HR_PAGE, ext(11, 5)); // a power meter, not wanted
    expect(found).toEqual([{ kind: 'trainer', id: 41234 }, { kind: 'heartRate', id: 777 }]);
  });

  it('reads live data and sends the rider weight and the hill', async () => {
    const usb = new FakeStick();
    stick = new AntStick(usb);
    const seen: TrainerData = {};
    stick.on('data', (d) => Object.assign(seen, d));
    await stick.connect([{ kind: 'trainer', id: 41234 }, { kind: 'heartRate', id: 777 }], body);
    stick.setLoad({ grade: 6.5 }); // set before the trainer has woken up
    expect(usb.pages(0x33)).toHaveLength(0);
    usb.page(0, TRAINER_PAGE);
    usb.page(1, HR_PAGE);
    await tick();
    expect(seen).toEqual({ power: 250, cadence: 88, hr: 143 });
    expect(usb.pages(0x37)[0].subarray(1, 3)).toEqual(Uint8Array.of(7500 & 0xff, 7500 >> 8));
    expect(gradeOf(usb.pages(0x33).at(-1)!)).toBeCloseTo(6.5);
    stick.setLoad({ grade: -3.25 });
    await tick();
    expect(gradeOf(usb.pages(0x33).at(-1)!)).toBeCloseTo(-3.25);
    stick.setLoad({ grade: -3.25, air: 0.25, crr: 0.004 });
    await tick();
    expect([...usb.pages(0x32).at(-1)!].slice(5)).toEqual([25, 127, 100]);
    expect(usb.pages(0x33).at(-1)![7]).toBe(80);
  });

  it('holds a power, and never sends an old slope or power after a new one', async () => {
    const usb = new FakeStick();
    stick = new AntStick(usb);
    await stick.connect([{ kind: 'trainer', id: 1 }], body);
    usb.page(0, TRAINER_PAGE);
    await tick();
    stick.setLoad({ watts: 200 });
    await tick();
    expect([...usb.pages(0x31).at(-1)!]).toEqual([0x31, 255, 255, 255, 255, 255, 0x20, 0x03]);
    const slopes = usb.pages(0x33).length;
    usb.failNext = 1;
    stick.setLoad({ grade: 3 }); // fails once, while a new power is already waiting
    stick.setLoad({ watts: 180 });
    await tick(2600);
    expect(usb.pages(0x33).length).toBe(slopes + 1);
    expect(usb.sent.at(-1)!.data[1]).toBe(0x31); // the repeat keeps the power, not a slope
    stick.setLoad({ grade: 0 });
    await tick();
    expect(usb.sent.at(-1)!.data[1]).toBe(0x33);
  });

  it('stops trusting a heart rate that keeps repeating without new beats', async () => {
    const usb = new FakeStick();
    stick = new AntStick(usb);
    const seen: number[] = [];
    stick.on('data', (d: TrainerData) => { if (d.hr) seen.push(d.hr); });
    await stick.connect([{ kind: 'heartRate', id: 777 }], body);
    for (const [beats, hr] of [[9, 72], [9, 72], [9, 72], [10, 75], [10, 75]]) usb.page(1, [4, 0, 0, 0, 0, 0, beats, hr]);
    expect(seen).toEqual([72, 75]);
  });

  it('sends the hill again when the radio message fails', async () => {
    const usb = new FakeStick();
    stick = new AntStick(usb);
    await stick.connect([{ kind: 'trainer', id: 1 }], body);
    usb.page(0, TRAINER_PAGE);
    await tick();
    const before = usb.pages(0x33).length;
    usb.failNext = 2;
    stick.setLoad({ grade: 4 });
    await tick();
    expect(usb.pages(0x33).length - before).toBe(3);
  });

  it('repeats the hill while the gradient is steady', async () => {
    const usb = new FakeStick();
    stick = new AntStick(usb);
    await stick.connect([{ kind: 'trainer', id: 1 }], body);
    usb.page(0, TRAINER_PAGE);
    await tick();
    const before = usb.pages(0x33).length;
    await tick(2600);
    expect(usb.pages(0x33).length).toBeGreaterThan(before);
  });

  it('reports a lost signal, and a stick that does not answer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const usb = new FakeStick();
    stick = new AntStick(usb);
    const signals: unknown[] = [];
    stick.on('signal', (...a) => signals.push(a));
    await stick.connect([{ kind: 'trainer', id: 1 }], body);
    usb.page(0, TRAINER_PAGE);
    vi.setSystemTime(Date.now() + 6000);
    await tick(400);
    vi.useRealTimers();
    expect(signals).toEqual([['trainer', true], ['trainer', false]]);
    usb.mute = true;
    await expect(stick.init()).rejects.toThrow(/did not answer/);
  });
});

describe('messages', () => {
  it('skips noise and damaged messages', () => {
    const good = encodeAnt(ID.broadcast, [0, ...HR_PAGE]);
    const bad = Uint8Array.from(good); bad[6] ^= 0xff;
    const out = new AntParser().push([1, 2, 0xa4, ...bad, ...good]);
    expect(out).toHaveLength(1);
    expect(out[0].data[8]).toBe(143);
  });

  it('encodes FE-C pages as the profile describes', () => {
    expect([...trackResistancePage(0)]).toEqual([0x33, 255, 255, 255, 255, 0x20, 0x4e, 100]);
    expect(decodeTrainerPage(Uint8Array.of(0x10, 25, 0, 0, 0x10, 0x27, 0xff, 0))).toEqual({ speed: 10 });
    const p = userConfigPage(80, 10);
    expect((p[4] >> 4) | (p[5] << 4)).toBe(200); // 10 kg in 0.05 kg units
  });

  it('encodes a target power for both kinds of connection', () => {
    expect([...targetPowerPage(250.25)].slice(6)).toEqual([0xe9, 0x03]);
    expect([...targetPowerPage(-5)].slice(6)).toEqual([0, 0]);
    expect([...ftmsLoad({ watts: 300 })]).toEqual([0x05, 0x2c, 0x01]);
    expect(ftmsLoad({ grade: 2 })[0]).toBe(0x11);
  });

  it('encodes and decodes Bluetooth fitness machine data', () => {
    const v = new DataView(ftmsSimulation(-4.25).buffer);
    expect(v.getUint8(0)).toBe(0x11);
    expect(v.getInt16(3, true)).toBe(-425);
    // Speed 30.00 km/h, cadence 90 rpm, power 215 W, and a heart rate that is ignored.
    const b = Uint8Array.of(0x44, 0x02, 0xb8, 0x0b, 180, 0, 215, 0, 150);
    expect(decodeIndoorBike(new DataView(b.buffer))).toEqual({ speed: 30 / 3.6, cadence: 90, power: 215 });
    expect(decodeHeartRate(new DataView(Uint8Array.of(0, 128).buffer))).toBe(128);
    expect(decodeHeartRate(new DataView(Uint8Array.of(1, 128, 0).buffer))).toBe(128);
    expect(decodeHeartRate(new DataView(Uint8Array.of(0b100, 72).buffer))).toBeNull();
    expect([...tacxFrame(trackResistancePage(0))].slice(0, 5)).toEqual([0xa4, 9, 0x4f, 5, 0x33]);
  });
});

const hasGcc = process.platform === 'linux' && (() => { try { execFileSync('gcc', ['--version']); return true; } catch { return false; } })();

describe('Garmin USB driver (libusb-win32)', () => {
  it.runIf(hasGcc)('walks the driver structures, reads and writes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usb-'));
    const so = path.join(dir, 'libusb0.so');
    execFileSync('gcc', ['-shared', '-fPIC', '-o', so, 'tests/native/fake_libusb0.c']);
    const usb = (await openLibusb0(loadLibusb0(so)))!;
    expect(usb.driver).toBe('libusb-win32');
    const got: number[] = [];
    usb.onData = (b) => got.push(...b);
    await usb.write(encodeAnt(ID.reset, [0]));
    await tick(300);
    // The fake echoes whatever was written.
    expect(got).toEqual([...encodeAnt(ID.reset, [0])]);
    await usb.close();
    await expect(usb.write(Uint8Array.of(1))).rejects.toThrow(/closed/);
  });

  it('is skipped quietly when the driver is not installed', () => {
    expect(loadLibusb0('no-such-driver.dll')).toBeNull();
  });
});
