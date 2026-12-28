/** Reads the messages out of a FIT file: just enough of the format for workouts. */

/** Values by field number, as they are stored. */
export interface FitMessage { num: number; fields: Map<number, number | string> }
interface Definition { num: number; little: boolean; fields: { num: number; size: number; type: number }[]; skip: number }

export function readFit(bytes: Uint8Array): FitMessage[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  if (bytes.length < 14 || text.decode(bytes.subarray(8, 12)) !== '.FIT') throw new Error('This is not a FIT file.');
  const end = Math.min(bytes.length, bytes[0] + v.getUint32(4, true));
  const kinds = new Map<number, Definition>();
  const out: FitMessage[] = [];
  let at = bytes[0];
  try {
    while (at < end) {
      const head = bytes[at++];
      const compressed = (head & 0x80) !== 0; // carries a time in the header, which workouts do not need
      const local = compressed ? (head >> 5) & 3 : head & 0xf;
      if (!compressed && head & 0x40) {
        const little = bytes[at + 1] === 0;
        const def: Definition = { num: v.getUint16(at + 2, little), little, fields: [], skip: 0 };
        const count = v.getUint8(at + 4);
        at += 5;
        for (let i = 0; i < count; i++, at += 3) def.fields.push({ num: v.getUint8(at), size: v.getUint8(at + 1),
          type: v.getUint8(at + 2) });
        if (head & 0x20) {
          const own = v.getUint8(at++);
          for (let i = 0; i < own; i++, at += 3) def.skip += v.getUint8(at + 1);
        }
        kinds.set(local, def);
        continue;
      }
      const def = kinds.get(local);
      if (!def) throw new RangeError();
      const fields: FitMessage['fields'] = new Map();
      for (const f of def.fields) {
        const value = read(f, def.little);
        if (value !== null) fields.set(f.num, value);
        at += f.size;
      }
      at += def.skip;
      out.push({ num: def.num, fields });
    }
  } catch {
    throw new Error('This FIT file is damaged.');
  }
  return out;

  /** Null for a value the file marks as not set, and for kinds that workouts do not use. */
  function read({ size, type }: { size: number; type: number }, little: boolean): number | string | null {
    if (at + size > bytes.length) throw new RangeError();
    if (type === 0x07) return text.decode(bytes.subarray(at, at + size)).split('\0')[0] || null;
    const base = type & 0x1f;
    const value = base === 0x00 || base === 0x02 ? [v.getUint8(at), 0xff]
      : base === 0x04 && size === 2 ? [v.getUint16(at, little), 0xffff]
        : base === 0x06 && size === 4 ? [v.getUint32(at, little), 0xffffffff] : null;
    return value && value[0] !== value[1] ? value[0] : null;
  }
}
