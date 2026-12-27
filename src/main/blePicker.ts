import { ipcMain, type WebContents } from 'electron';
import type { DeviceKind } from '../shared/api';
import { oneOf, text } from './checks';
import { DEVICE_KINDS } from '../shared/api';

const GIVE_UP_MS = 20_000;

/** Chooses among the Bluetooth devices Chromium finds: the one the rider clicks, or one used before. */
export class BlePicker {
  private pick: ((id: string) => void) | null = null;
  private known: { id: string; name: string } | null = null;

  constructor(private readonly page: WebContents) {
    page.on('select-bluetooth-device', (event, devices, callback) => {
      event.preventDefault(); // the list keeps growing until something is picked
      this.pick = callback;
      if (!this.known) {
        page.send('ble-found', devices.map((d) => ({ id: d.deviceId, name: d.deviceName })));
        return;
      }
      const { id, name } = this.known;
      const d = devices.find((x) => x.deviceId === id) ?? devices.find((x) => x.deviceName === name);
      if (d) this.choose(d.deviceId);
    });
    ipcMain.removeAllListeners('ble-pick');
    ipcMain.on('ble-pick', (e, id: unknown) => {
      if (e.sender !== page || typeof id !== 'string') return;
      this.known = null;
      this.choose(id);
    });
  }

  /** An empty id ends the search. */
  private choose(id: string): void {
    this.pick?.(id);
    this.pick = null;
  }

  async reconnect(kind: DeviceKind, id: string, name: string): Promise<void> {
    this.known = { id: text(id), name: text(name) };
    const giveUp = setTimeout(() => this.choose(''), GIVE_UP_MS);
    try {
      // Chromium opens Bluetooth only after a click. The rider chose this device with one before.
      await this.page.executeJavaScript(`window.reconnectBle(${JSON.stringify(oneOf(DEVICE_KINDS)(kind))})`, true);
    } finally {
      clearTimeout(giveUp);
      this.known = null;
    }
  }
}
