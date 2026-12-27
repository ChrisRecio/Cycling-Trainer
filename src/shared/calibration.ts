/** Spin-down calibration: get up to a speed, stop pedalling, and let the trainer time how it slows down. */

export type CalibrationStep = 'waiting' | 'faster' | 'coast' | 'done' | 'failed' | 'noAnswer';

/** Page 1: ask an ANT+ trainer (or a Tacx over Bluetooth) for a spin-down. */
export const spinDownPage = (): Uint8Array => Uint8Array.of(0x01, 0x80, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff);
export const FTMS_SPIN_DOWN = Uint8Array.of(0x13, 0x01);
/** A fitness machine's answer to a command from an app that is not in control of it. */
export const FTMS_NO_CONTROL = 5;

const ANSWER_SECONDS = 20;
const TOTAL_SECONDS = 240;

/** Follows one spin-down from what the trainer reports. Times are in seconds. */
export class Calibration {
  step: CalibrationStep = 'waiting';
  /** m/s the trainer wants before the rider stops pedalling. */
  target: number | null = null;

  constructor(private readonly started: number) {}

  get over(): boolean { return this.step === 'done' || this.step === 'failed' || this.step === 'noAnswer'; }

  /** Pages 1 and 2 of an FE-C trainer; others are ignored. */
  page(p: Uint8Array): void {
    if (this.over) return;
    if (p[0] === 0x01) { this.step = p[1] & 0x80 ? 'done' : 'failed'; return; }
    if (p[0] !== 0x02) return;
    const target = p[4] | (p[5] << 8);
    if (target !== 0xffff && target > 0) this.target = target / 1000;
    const speed = p[2] >> 6; // 1 too slow, 2 fast enough
    // Once coasting, the wheel is meant to drop below the target again.
    if (speed >= 2) this.step = 'coast';
    else if (this.step !== 'coast') this.step = 'faster';
  }

  /** The fitness machine's answer to the request, on its control point. */
  controlReply(v: DataView): void {
    if (this.over || v.byteLength < 3 || v.getUint8(0) !== 0x80 || v.getUint8(1) !== 0x13) return;
    if (v.getUint8(2) === FTMS_NO_CONTROL) return; // asked again once control is back
    if (v.getUint8(2) !== 1) { this.step = 'noAnswer'; return; } // it knows no spin-down
    if (v.byteLength >= 7) this.target = v.getUint16(5, true) / 100 / 3.6 || null;
    if (this.step === 'waiting') this.step = 'faster';
  }

  /** News on the fitness machine's status characteristic. */
  status(v: DataView): void {
    if (this.over || v.byteLength < 2 || v.getUint8(0) !== 0x14) return;
    this.step = ({ 1: 'faster', 2: 'done', 3: 'failed', 4: 'coast' } as const)[v.getUint8(1) as 1 | 2 | 3 | 4] ?? this.step;
  }

  tick(now: number): void {
    if (this.over) return;
    if (this.step === 'waiting' && now - this.started > ANSWER_SECONDS) this.step = 'noAnswer';
    else if (now - this.started > TOTAL_SECONDS) this.step = 'failed';
  }
}
