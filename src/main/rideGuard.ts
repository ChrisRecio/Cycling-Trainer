import { powerSaveBlocker } from 'electron';
import type { RecoveredRide } from '../shared/api';
import type { Store } from './store';

/** What the desktop side has to know about the ride on the screen, and about one that was cut off. */
export class RideGuard {
  /** The ride the last crash cut off, until the rider has answered. A screen that crashes before that asks again. */
  recovered: RecoveredRide | null = null;
  private awake: number | null = null;

  constructor(private readonly store: Pick<Store, 'recover'>) {}

  /** A ride is under way. */
  riding = false;

  begin(): void {
    this.riding = true;
    this.awake ??= powerSaveBlocker.start('prevent-display-sleep');
  }

  over(): void {
    this.riding = false;
    if (this.awake !== null) powerSaveBlocker.stop(this.awake);
    this.awake = null;
  }

  recover(): void {
    try { this.recovered = this.store.recover() ?? this.recovered; } catch (e) { console.error('Could not recover the last ride:', e); }
  }
}
