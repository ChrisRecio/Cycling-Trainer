/**
 * Opens the USB ANT+ stick with whichever driver Windows has bound to it.
 *
 * Garmin's own driver is libusb-win32, reached through the libusb0.dll it installs.
 * Sticks on WinUSB (often switched with Zadig) are reached through the `usb` package.
 * Supporting both means nobody has to replace a driver that other programs rely on.
 */
import type { AntTransport } from './stick';

const VENDOR = 0x0fcf;
// Automated tests look through the USB devices as usual, but leave a real stick and its trainer alone.
const PRODUCTS = process.env.CYCLING_TRAINER_TEST_DIR ? [] : [0x1008, 0x1009];
const EP_IN = 0x81;
const EP_OUT = 0x01;

export class NoStickError extends Error {}

type Open = () => Promise<AntTransport | null>;
const drivers = (): Open[] => (process.platform === 'win32' ? [() => openLibusb0(), () => openWinUsb()] : [() => openWinUsb()]);

export async function openStick(ways = drivers()): Promise<AntTransport> {
  const problems: string[] = [];
  let present = false;
  for (const open of ways) {
    try {
      const t = await open();
      if (t) return t;
    } catch (e) {
      present = true;
      problems.push((e as Error).message);
    }
  }
  if (!present) throw new NoStickError('No USB ANT+ stick found.');
  throw new Error(`The ANT+ stick is plugged in but could not be opened. Close other cycling programs and try again. (${problems.join('; ')})`);
}

/* ---------- libusb-win32 ---------- */

// Offsets from lusb0_usb.h, which packs its structures and uses 512-byte paths, on 64-bit Windows.
const OFF = { next: 0, busDevices: 528, vendor: 544, product: 546 };

export interface Libusb0 {
  init(): void;
  find(): unknown | null;
  open(device: unknown): unknown;
  read(handle: unknown, buf: Buffer, timeout: number): Promise<number>;
  write(handle: unknown, buf: Buffer, timeout: number): Promise<number>;
  close(handle: unknown): void;
  error(): string;
}

export function loadLibusb0(path = 'libusb0.dll'): Libusb0 | null {
  const koffi = require('koffi') as typeof import('koffi');
  let lib: ReturnType<typeof koffi.load>;
  try { lib = koffi.load(path); } catch { return null; } // driver not installed
  const fn = {
    init: lib.func('void usb_init()'),
    findBusses: lib.func('int usb_find_busses()'),
    findDevices: lib.func('int usb_find_devices()'),
    getBusses: lib.func('void *usb_get_busses()'),
    open: lib.func('void *usb_open(void *dev)'),
    configure: lib.func('int usb_set_configuration(void *h, int configuration)'),
    claim: lib.func('int usb_claim_interface(void *h, int interface)'),
    release: lib.func('int usb_release_interface(void *h, int interface)'),
    read: lib.func('int usb_bulk_read(void *h, int ep, uint8_t *bytes, int size, int timeout)'),
    write: lib.func('int usb_bulk_write(void *h, int ep, uint8_t *bytes, int size, int timeout)'),
    close: lib.func('int usb_close(void *h)'),
    strerror: lib.func('const char *usb_strerror()'),
  };
  const transfer = (f: typeof fn.read, h: unknown, ep: number, buf: Buffer, timeout: number) =>
    new Promise<number>((resolve, reject) => {
      f.async(h, ep, buf, buf.length, timeout, (err: Error | null, n: number) => (err ? reject(err) : resolve(n)));
    });
  return {
    init: () => fn.init(),
    find() {
      fn.findBusses();
      fn.findDevices();
      for (let bus = fn.getBusses(); bus; bus = koffi.decode(bus, OFF.next, 'void *')) {
        for (let dev = koffi.decode(bus, OFF.busDevices, 'void *'); dev; dev = koffi.decode(dev, OFF.next, 'void *')) {
          if (koffi.decode(dev, OFF.vendor, 'uint16_t') === VENDOR
            && PRODUCTS.includes(koffi.decode(dev, OFF.product, 'uint16_t'))) return dev;
        }
      }
      return null;
    },
    open(dev) {
      const h = fn.open(dev);
      if (!h) throw new Error(`libusb0 open: ${fn.strerror()}`);
      if (fn.configure(h, 1) < 0 || fn.claim(h, 0) < 0) {
        const why = fn.strerror();
        fn.close(h);
        throw new Error(`libusb0 claim: ${why}`);
      }
      return h;
    },
    read: (h, buf, timeout) => transfer(fn.read, h, EP_IN, buf, timeout),
    write: (h, buf, timeout) => transfer(fn.write, h, EP_OUT, buf, timeout),
    close(h) { fn.release(h, 0); fn.close(h); },
    error: () => fn.strerror() as string,
  };
}

const TIMEOUT_CODE = -116; // ETIMEDOUT as returned by libusb-win32

export async function openLibusb0(lib = loadLibusb0()): Promise<AntTransport | null> {
  if (!lib) return null;
  lib.init();
  const dev = lib.find();
  if (!dev) return null;
  const handle = lib.open(dev);
  let open = true;
  const transport: AntTransport = {
    driver: 'libusb-win32',
    onData: () => {},
    onLost: () => {},
    async write(bytes) {
      if (!open) throw new Error('The ANT+ stick is closed.');
      const n = await lib.write(handle, Buffer.from(bytes), 1000);
      if (n < 0) throw new Error(`ANT+ stick write failed: ${lib.error()}`);
    },
    async close() {
      open = false;
      await reading;
      lib.close(handle);
    },
  };
  const reading = (async () => {
    const buf = Buffer.alloc(64);
    // Let the caller attach its handlers first.
    await new Promise((r) => setImmediate(r));
    while (open) {
      const n = await lib.read(handle, buf, 200);
      if (n > 0) transport.onData(Uint8Array.from(buf.subarray(0, n)));
      else if (n < 0 && n !== TIMEOUT_CODE && open) {
        open = false;
        setImmediate(() => { transport.onLost(new Error('The ANT+ stick was unplugged.')); });
      }
    }
  })();
  return transport;
}

/* ---------- WinUSB (and Linux) ---------- */

type WinUsbStick = Pick<USBDevice, 'open' | 'close' | 'selectConfiguration' | 'claimInterface' | 'transferIn' | 'transferOut'>;

async function findWinUsb(): Promise<WinUsbStick | undefined> {
  const { WebUSB } = require('usb') as typeof import('usb');
  const webusb = new WebUSB({ allowAllDevices: true });
  let device: Awaited<ReturnType<typeof webusb.findDeviceByIds>>;
  for (const product of PRODUCTS) device ??= await webusb.findDeviceByIds(VENDOR, product);
  // The package adds the WebUSB transfer methods at run time without typing them.
  return device as typeof device & WinUsbStick;
}

export async function openWinUsb(find = findWinUsb): Promise<AntTransport | null> {
  const dev = await find();
  if (!dev) return null;
  await dev.open();
  await dev.selectConfiguration(1).catch(() => {}); // already selected on Windows
  await dev.claimInterface(0);
  let open = true;
  const transport: AntTransport = {
    driver: 'WinUSB',
    onData: () => {},
    onLost: () => {},
    async write(bytes) {
      if (!open) throw new Error('The ANT+ stick is closed.');
      await dev.transferOut(EP_OUT, Uint8Array.from(bytes));
    },
    async close() {
      open = false;
      await dev.close().catch(() => {});
    },
  };
  void (async () => {
    await new Promise((r) => setImmediate(r));
    while (open) {
      try {
        const r = await dev.transferIn(EP_IN & 0x0f, 64);
        if (r.data?.byteLength) transport.onData(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
      } catch (e) {
        if (!open) return;
        if (/time/i.test((e as Error).message)) continue;
        open = false;
        transport.onLost(new Error('The ANT+ stick was unplugged.'));
      }
    }
  })();
  return transport;
}
