import fs from 'node:fs';
import path from 'node:path';

/** Null for a file that is missing or cannot be understood. */
export function readJson<T>(p: string): T | null {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) as T; } catch { return null; }
}

/** On disk in full before it replaces the old file, so a power cut leaves one or the other. */
export function writeAtomic(p: string, text: string): void {
  fs.writeFileSync(`${p}.tmp`, text, { flush: true });
  patiently(() => fs.renameSync(`${p}.tmp`, p));
}

const HELD = ['EBUSY', 'EPERM', 'EACCES'];

/** Windows may hold on to a file for a moment after a crash or while a virus scanner reads it, so try for up to 3 seconds. */
export function patiently<T>(work: () => T): T {
  for (let i = 0; ; i++) {
    try { return work(); } catch (e) {
      if (i >= 15 || !HELD.includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

/** An id that is safe to use as a file name. */
export function safeId(id: string): string {
  if (!/^[\w-]{1,100}$/.test(id)) throw new Error('Invalid id');
  return id;
}

/** Writes a new file, never over one that is there. */
export function keep(dir: string, name: string, ending: string, data: Uint8Array): string {
  for (let n = 1; ; n++) {
    const p = path.join(dir, `${name}${n > 1 ? ` ${n}` : ''}.${ending}`);
    if (fs.existsSync(p)) continue;
    fs.writeFileSync(p, data);
    return p;
  }
}

/** Date, time and course, in characters Windows allows in a file name. */
export function fileName(d: Date, courseName: string): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const time = `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  // eslint-disable-next-line no-control-regex -- Windows does not allow them
  return `${day} ${time} ${courseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 60)}`;
}
