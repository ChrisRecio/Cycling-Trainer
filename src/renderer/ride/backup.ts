import { SAMPLE_KEYS, type RideSamples } from '../../shared/rides';
import type { RideSession } from '../../shared/session';

const EVERY = 5; // seconds of riding between crash-safe saves
const WARN_AGAIN = 60_000; // ms

/** Writes the ride to disk as it goes, so that a crash or power cut costs a few seconds at most. */
export class Backup {
  private written = 0;
  private writing = false;
  private warnedAt = -Infinity;

  constructor(private readonly session: RideSession, private readonly warn: (text: string) => void) {}

  begin(): void {
    const { samples: _samples, efforts: _efforts, ...header } = this.session.toRide();
    window.api.beginRide(header).catch(this.failed);
  }

  tick(): void {
    if (this.session.samples.t.length - this.written >= EVERY && !this.writing) void this.write();
  }

  /** Seconds that could not be written are sent again with the next ones. */
  private async write(): Promise<void> {
    const { distance, samples, timer, trail, workout } = this.session;
    const upTo = samples.t.length;
    const rows = Object.fromEntries(SAMPLE_KEYS.map((k) => [k, samples[k].slice(this.written, upTo)])) as unknown as RideSamples;
    this.writing = true;
    try {
      await window.api.logRide(rows, [...timer.efforts], workout?.save(), trail?.route(distance));
      this.written = upTo;
    } catch { this.failed(); }
    this.writing = false;
  }

  private readonly failed = (): void => {
    if (performance.now() - this.warnedAt < WARN_AGAIN) return;
    this.warnedAt = performance.now();
    this.warn('This ride is not being backed up. Check that your disk has free space.');
  };
}
