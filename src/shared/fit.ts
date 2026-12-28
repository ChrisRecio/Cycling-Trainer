import type { Course } from './course';
import { caloriesFor, rideTotals, ridden, type Ride } from './rides';

/**
 * Writes a ride as a FIT activity file (cycling, virtual activity), the format Garmin
 * Connect imports. Field numbers and types follow the public FIT profile.
 */

const FIT_EPOCH = Date.UTC(1989, 11, 31) / 1000;
const SEMICIRCLES = 2 ** 31 / 180;

type BaseType = 'enum' | 'uint8' | 'uint16' | 'uint32' | 'sint32' | 'uint32z';
const TYPES: Record<BaseType, { code: number; size: number; invalid: number }> = {
  enum: { code: 0x00, size: 1, invalid: 0xff },
  uint8: { code: 0x02, size: 1, invalid: 0xff },
  uint16: { code: 0x84, size: 2, invalid: 0xffff },
  uint32: { code: 0x86, size: 4, invalid: 0xffffffff },
  sint32: { code: 0x85, size: 4, invalid: 0x7fffffff },
  uint32z: { code: 0x8c, size: 4, invalid: 0 },
};

type Field = [num: number, type: BaseType, value: number | null];

const MSG = { fileId: 0, session: 18, lap: 19, record: 20, event: 21, activity: 34 };

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
];

export function fitCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    for (const nibble of [b & 0xf, b >> 4]) {
      crc = (crc >> 4) ^ CRC_TABLE[crc & 0xf] ^ CRC_TABLE[nibble];
    }
  }
  return crc;
}

class Writer {
  private buf = new Uint8Array(65536);
  private view = new DataView(this.buf.buffer);
  private len = 0;
  private defined = new Map<number, string>();

  private room(n: number): void {
    if (this.len + n <= this.buf.length) return;
    const bigger = new Uint8Array(this.buf.length * 2);
    bigger.set(this.buf);
    this.buf = bigger;
    this.view = new DataView(bigger.buffer);
  }

  private put(size: number, value: number): void {
    this.room(size);
    if (size === 1) this.view.setUint8(this.len, value);
    else if (size === 2) this.view.setUint16(this.len, value, true);
    else this.view.setUint32(this.len, value >>> 0, true);
    this.len += size;
  }

  message(global: number, local: number, fields: Field[]): void {
    const layout = `${global}:${fields.map((f) => `${f[0]}${f[1]}`).join()}`;
    if (this.defined.get(local) !== layout) {
      this.defined.set(local, layout);
      this.put(1, 0x40 | local);
      this.put(1, 0);
      this.put(1, 0); // little endian
      this.put(2, global);
      this.put(1, fields.length);
      for (const [num, type] of fields) {
        this.put(1, num);
        this.put(1, TYPES[type].size);
        this.put(1, TYPES[type].code);
      }
    }
    this.put(1, local);
    for (const [, type, value] of fields) {
      const { size, invalid } = TYPES[type];
      this.put(size, value === null || !Number.isFinite(value) ? invalid : Math.round(value));
    }
  }

  finish(): Uint8Array {
    const out = new Uint8Array(14 + this.len + 2);
    const v = new DataView(out.buffer);
    out.set([14, 0x20]);
    v.setUint16(2, 2132, true);
    v.setUint32(4, this.len, true);
    out.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
    v.setUint16(12, fitCrc(out.subarray(0, 12)), true);
    out.set(this.buf.subarray(0, this.len), 14);
    v.setUint16(14 + this.len, fitCrc(out.subarray(0, 14 + this.len)), true);
    return out;
  }
}

const MODE = { start: 0, stop: 1, stopAll: 4 };

export function encodeFit(ride: Ride, course: Course): Uint8Array {
  const { samples: s } = ride;
  if (s.t.length < 2) throw new Error('The ride is too short to save as a FIT file.');
  const start = Math.round(Date.parse(ride.startedAt) / 1000) - FIT_EPOCH;
  const stamp = (i: number) => start + Math.round(s.wall[i]);
  const w = new Writer();
  w.message(MSG.fileId, 0, [
    [0, 'enum', 4], // activity
    [1, 'uint16', 255], // manufacturer: development
    [2, 'uint16', 1],
    [3, 'uint32z', (start % 0xfffffffe) + 1],
    [4, 'uint32', start],
  ]);
  writeRecords(w, ride, course, stamp);
  writeTotals(w, ride, start, stamp(s.t.length - 1));
  return w.finish();
}

/** Every sample of the ride, with the timer stopped and started around each pause. */
function writeRecords(w: Writer, ride: Ride, course: Course, stamp: (i: number) => number): void {
  const { samples: s } = ride;
  const along = ridden(s.d, ride.startDistance);
  const event = (at: number, mode: number) => w.message(MSG.event, 1, [
    [253, 'uint32', at], [0, 'enum', 0], // the timer
    [1, 'enum', mode],
  ]);
  event(stamp(0), MODE.start);
  let last = -1;
  for (let i = 0; i < s.t.length; i++) {
    const dt = i ? s.t[i] - s.t[i - 1] : 0;
    // A pause shows as real time passing while ride time stands still.
    if (i && s.wall[i] - s.wall[i - 1] > dt + 3) {
      event(stamp(i - 1), MODE.stop);
      event(stamp(i), MODE.start);
    }
    if (stamp(i) === last) continue;
    last = stamp(i);
    const p = course.centre(s.d[i]);
    const [lon, lat] = course.toLonLat(p.x, p.y);
    w.message(MSG.record, 2, [
      [253, 'uint32', stamp(i)],
      [0, 'sint32', lat * SEMICIRCLES],
      [1, 'sint32', lon * SEMICIRCLES],
      [5, 'uint32', along[i] * 100],
      [2, 'uint16', (p.z + 500) * 5],
      [6, 'uint16', s.speed[i] * 1000],
      [7, 'uint16', s.power[i]],
      [3, 'uint8', s.hr[i] || null],
      [4, 'uint8', s.cadence[i]],
    ]);
  }
  event(stamp(s.t.length - 1), MODE.stopAll);
}

/** The ride as one lap, one session and one activity. Times are in FIT's own seconds. */
function writeTotals(w: Writer, ride: Ride, start: number, end: number): void {
  const { samples: s } = ride;
  const elapsed = (s.wall[s.wall.length - 1] - s.wall[0]) * 1000;
  const timer = ride.seconds * 1000;
  const top = rideTotals(s);
  const totals = (o: Record<string, number>): Field[] => [
    [253, 'uint32', end],
    [2, 'uint32', start],
    [7, 'uint32', elapsed],
    [8, 'uint32', timer],
    [9, 'uint32', ride.distance * 100],
    [11, 'uint16', caloriesFor(top.kilojoules)],
    [o.avgSpeed, 'uint16', (ride.distance / Math.max(1, ride.seconds)) * 1000],
    [o.maxSpeed, 'uint16', top.maxSpeed * 1000],
    [o.avgHr, 'uint8', ride.avgHr || null],
    [o.maxHr, 'uint8', top.maxHr || null],
    [o.avgPower, 'uint16', ride.avgPower],
    [o.maxPower, 'uint16', top.maxPower],
    [o.ascent, 'uint16', ride.ascent],
  ];
  w.message(MSG.lap, 3, [
    ...totals({ avgSpeed: 13, maxSpeed: 14, avgHr: 15, maxHr: 16, avgPower: 19, maxPower: 20, ascent: 21 }),
    [254, 'uint16', 0],
  ]);
  w.message(MSG.session, 4, [
    ...totals({ avgSpeed: 14, maxSpeed: 15, avgHr: 16, maxHr: 17, avgPower: 20, maxPower: 21, ascent: 22 }),
    [254, 'uint16', 0],
    [5, 'enum', 2], // cycling
    [6, 'enum', 58], // virtual activity
    [25, 'uint16', 0],
    [26, 'uint16', 1],
  ]);
  const local = end - new Date(Date.parse(ride.startedAt)).getTimezoneOffset() * 60;
  w.message(MSG.activity, 5, [
    [253, 'uint32', end], [0, 'uint32', timer], [1, 'uint16', 1],
    [2, 'enum', 0], [3, 'enum', 26], [4, 'enum', 1], [5, 'uint32', local],
  ]);
}
