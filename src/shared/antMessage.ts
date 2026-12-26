/** Framing for ANT serial messages: sync, length, id, payload, XOR checksum. */

const SYNC = 0xa4;

export const ID = {
  event: 0x40, unassign: 0x41, assign: 0x42, period: 0x43, searchTimeout: 0x44, frequency: 0x45,
  networkKey: 0x46, reset: 0x4a, open: 0x4b, close: 0x4c, broadcast: 0x4e, acknowledged: 0x4f,
  channelId: 0x51, openScan: 0x5b, extended: 0x66, startup: 0x6f,
} as const;

export interface AntMessage { id: number; data: Uint8Array }

export function encodeAnt(id: number, data: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(data.length + 4);
  out[0] = SYNC;
  out[1] = data.length;
  out[2] = id;
  out.set(data, 3);
  let x = 0;
  for (let i = 0; i < out.length - 1; i++) x ^= out[i];
  out[out.length - 1] = x;
  return out;
}

/** Reassembles messages from a byte stream and skips damaged ones. */
export class AntParser {
  private buf: number[] = [];

  push(chunk: ArrayLike<number>): AntMessage[] {
    for (let i = 0; i < chunk.length; i++) this.buf.push(chunk[i]);
    const out: AntMessage[] = [];
    for (;;) {
      const at = this.buf.indexOf(SYNC);
      if (at < 0) { this.buf = []; break; }
      if (at > 0) this.buf.splice(0, at);
      if (this.buf.length < 4) break;
      const total = this.buf[1] + 4;
      if (total > 64) { this.buf.shift(); continue; }
      if (this.buf.length < total) break;
      let x = 0;
      for (let i = 0; i < total; i++) x ^= this.buf[i];
      if (x !== 0) { this.buf.shift(); continue; }
      out.push({ id: this.buf[2], data: Uint8Array.from(this.buf.slice(3, total - 1)) });
      this.buf.splice(0, total);
    }
    return out;
  }
}
