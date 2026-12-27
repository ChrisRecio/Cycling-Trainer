/** Power meters and cadence sensors, over ANT+ and Bluetooth. */
import type { TrainerData } from './fec';

const STILL_SECONDS = 3; // the same turn repeated for this long means the cranks have stopped

/** Works out cadence from a running count of turns and the time of the last one, in 1/1024 s. */
export class CrankCounter {
  private last: { turns: number; time: number; at: number } | null = null;

  /** Null until two different turns have been seen. `now` is in seconds. */
  update(turns: number, time: number, now: number): number | null {
    const { last } = this;
    if (!last) { this.last = { turns, time, at: now }; return null; }
    if (time === last.time || turns === last.turns) return now - last.at > STILL_SECONDS ? 0 : null;
    const rpm = (((turns - last.turns) & 0xffff) * 60 * 1024) / ((time - last.time) & 0xffff);
    const gap = now - last.at;
    this.last = { turns, time, at: now };
    // After a break the counters say nothing about the pace now.
    return gap > 10 || rpm > 250 ? null : Math.round(rpm);
  }
}

/** Reads the pages of one ANT+ power meter (type 11). */
export class PowerMeterPages {
  private count = -1;
  private at = 0;

  read(p: Uint8Array, now: number): TrainerData | null {
    if (p[0] !== 0x10) return null; // every power meter sends this page beside its own
    if (p[1] !== this.count) { this.count = p[1]; this.at = now; }
    // Some meters repeat their last reading after the cranks stop.
    const still = now - this.at > STILL_SECONDS;
    return { power: still ? 0 : p[6] | (p[7] << 8), ...(p[3] !== 0xff && { cadence: still ? 0 : p[3] }) };
  }
}

/** Reads the pages of one ANT+ cadence sensor (type 122). */
export class CadencePages {
  private readonly cranks = new CrankCounter();

  read(p: Uint8Array, now: number): TrainerData | null {
    const cadence = this.cranks.update(p[6] | (p[7] << 8), p[4] | (p[5] << 8), now);
    return cadence === null ? null : { cadence };
  }
}

/** Cycling Power Measurement (0x2A63). */
export function decodeCyclingPower(v: DataView, cranks: CrankCounter, now: number): TrainerData {
  const flags = v.getUint16(0, true);
  const out: TrainerData = { power: Math.max(0, v.getInt16(2, true)) };
  const at = 4 + (flags & 1 ? 1 : 0) + (flags & 4 ? 2 : 0) + (flags & 0x10 ? 6 : 0);
  if (flags & 0x20) {
    const cadence = cranks.update(v.getUint16(at, true), v.getUint16(at + 2, true), now);
    if (cadence !== null) out.cadence = cadence;
  }
  return out;
}

/** Cycling Speed and Cadence Measurement (0x2A5B); null when it has no cranks in it. */
export function decodeSpeedCadence(v: DataView, cranks: CrankCounter, now: number): TrainerData | null {
  const flags = v.getUint8(0);
  if (!(flags & 2)) return null;
  const at = 1 + (flags & 1 ? 6 : 0);
  const cadence = cranks.update(v.getUint16(at, true), v.getUint16(at + 2, true), now);
  return cadence === null ? null : { cadence };
}
