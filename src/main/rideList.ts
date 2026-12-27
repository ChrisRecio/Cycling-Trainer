import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { RideWithEfforts } from '../shared/api';
import { writeAtomic } from './files';

type Rows = Record<string, { stamp: string; row: RideWithEfforts }>;
const sum = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * What the list of rides shows, kept on disk, because reading every second of every ride at each start is slow.
 * It is only a copy: a list that is damaged, or made by another version of the app, is left aside and made again.
 */
export class RideList {
  private rows: Rows | null = null;
  private changed = false;

  constructor(private readonly file: string, private readonly version: string) {}

  /** The row for a ride file, if that file is still as it was. */
  get(name: string, stamp: string): RideWithEfforts | null {
    this.rows ??= this.read();
    return Object.hasOwn(this.rows, name) && this.rows[name].stamp === stamp ? this.rows[name].row : null;
  }

  set(name: string, stamp: string, row: RideWithEfforts): void {
    this.rows ??= this.read();
    this.rows[name] = { stamp, row };
    this.changed = true;
  }

  /** Writes the list if it changed, without the rides that are no longer among `names`. */
  save(names: string[]): void {
    const rows = this.rows;
    if (!rows) return;
    const there = new Set(names);
    for (const name of Object.keys(rows)) if (!there.has(name)) { delete rows[name]; this.changed = true; }
    if (!this.changed) return;
    const text = JSON.stringify(rows);
    try {
      writeAtomic(this.file, `${this.version} ${sum(text)}\n${text}`);
      this.changed = false;
    } catch (e) { console.error('Could not keep the list of rides:', e); } // the next start only takes longer
  }

  private read(): Rows {
    try {
      const all = fs.readFileSync(this.file, 'utf8');
      const cut = all.indexOf('\n');
      const text = all.slice(cut + 1);
      if (all.slice(0, cut) === `${this.version} ${sum(text)}`) return JSON.parse(text) as Rows;
    } catch { /* there is none yet */ }
    return {};
  }
}
