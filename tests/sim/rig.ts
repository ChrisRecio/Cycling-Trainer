/** The app's own device code, wired up as in the app, to a pretend trainer. Time is pretended too. */
import { vi } from 'vitest';
import { AntLink } from '../../src/main/ant/link';
import { Devices } from '../../src/renderer/devices';
import { DEFAULT_SETTINGS, type AntEvent, type SavedDevice, type Settings } from '../../src/shared/api';
import type { TrainerLoad } from '../../src/shared/fec';
import { Air } from './antStick';
import { SimBleDevice, type BleOptions } from './bluetooth';
import type { Flux2 } from './flux2';

export interface Rig {
  air: Air;
  ble: SimBleDevice;
  devices: Devices;
  trainer: Flux2;
  settings: Settings;
  save(change: Partial<Settings>): void;
  run(seconds: number, each?: () => void): Promise<void>;
  stop(): Promise<void>;
}

const SAVED: Record<'ant' | 'ble', SavedDevice> = {
  ant: { kind: 'trainer', via: 'ant', id: '41234', name: 'Trainer 41234' },
  ble: { kind: 'trainer', via: 'ble', id: 'windows-id', name: 'Tacx Flux-2 41234' },
};

export async function rig(over: 'ant' | BleOptions, change: Partial<Settings> = {}): Promise<Rig> {
  vi.useFakeTimers();
  const air = new Air();
  const { trainer } = air;
  const ble = new SimBleDevice(trainer, over === 'ant' ? { service: 'ftms' } : over); // over ANT+ nobody connects to it
  let settings: Settings = { ...DEFAULT_SETTINGS, riderKg: 70, bikeKg: 9, devices: [SAVED[over === 'ant' ? 'ant' : 'ble']], ...change };
  let tell: (e: AntEvent) => void = () => {};
  const link = new AntLink(air.open, () => settings, (e) => tell(structuredClone(e)));
  vi.stubGlobal('window', { api: {
    onAnt: (fn: typeof tell) => { tell = fn; },
    antConnect: () => link.mode('connect'), antScan: () => link.mode('scan'),
    calibrateAnt: async (on: boolean) => link.calibrate(on), setLoad: (l: TrainerLoad) => link.setLoad(structuredClone(l)),
    bleReconnect: async (kind: SavedDevice['kind'], id: string) => { await devices.connectBle(kind, () => id); },
  } });
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => {
    if (!ble.inRange || !trainer.on) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');
    return ble;
  } } });
  const devices = new Devices(settings);
  void devices.connectAnt();
  return {
    air, ble, devices, trainer,
    get settings() { return settings; },
    save(c) { settings = { ...settings, ...c }; devices.setSettings(settings); link.setBody(settings); },
    async run(seconds, each) {
      for (let left = seconds * 1000; left > 0; left -= 100) {
        await vi.advanceTimersByTimeAsync(Math.min(100, left));
        each?.();
      }
    },
    async stop() {
      devices.forget('trainer');
      const off = link.mode('off');
      await vi.advanceTimersByTimeAsync(3000);
      await off;
      air.stop();
      ble.stop();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    },
  };
}
