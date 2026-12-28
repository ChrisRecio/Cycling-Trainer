/** ANT+ FE-C (fitness equipment) and heart rate pages. Tacx also sends these over Bluetooth. */

/** A road for the trainer to imitate: slope in percent, air drag in kg/m and rolling resistance. */
export interface Road { grade: number; air?: number; crr?: number }
/** What the trainer is told to do: feel like a road, or hold a power in watts. */
export type TrainerLoad = Road | { watts: number };
const AIR = 0.39;
const CRR = 0.005;

/** Small wobbles are not worth a radio message. */
export const sameLoad = (a: TrainerLoad, b: TrainerLoad): boolean => ('watts' in a
  ? 'watts' in b && Math.abs(a.watts - b.watts) < 1
  : 'grade' in b && Math.abs(a.grade - b.grade) < 0.05
    && Math.abs((a.air ?? AIR) - (b.air ?? AIR)) < 0.01 && a.crr === b.crr);

export const MAX_TARGET_WATTS = 2000;

export const loadPage = (l: TrainerLoad): Uint8Array => ('watts' in l ? targetPowerPage(l.watts) : trackResistancePage(l.grade, l.crr));

export interface TrainerData {
  power?: number;
  cadence?: number;
  speed?: number;
  hr?: number;
  /** Whether the trainer says it has to be calibrated before its numbers can be trusted. */
  uncalibrated?: boolean;
  /** It has not been told the rider's weight. */
  weightless?: boolean;
}

/** Decode an 8-byte page from a trainer; null for pages without live data. */
export function decodeTrainerPage(p: Uint8Array): TrainerData | null {
  switch (p[0] & 0x7f) {
    case 0x10: { // general data
      const speed = p[4] | (p[5] << 8);
      const out: TrainerData = {};
      if (speed !== 0xffff) out.speed = speed / 1000;
      // Its heart rate byte is ignored: it can disagree with the rider's own monitor.
      return out;
    }
    case 0x19: { // trainer data
      const power = p[5] | ((p[6] & 0x0f) << 8);
      const out: TrainerData = {};
      if (power !== 0xfff) out.power = power;
      if (p[2] !== 0xff) out.cadence = p[2];
      out.uncalibrated = (p[6] & 0x30) !== 0; // its power, or its resistance
      if (p[6] & 0x40) out.weightless = true;
      return out;
    }
    default:
      return null;
  }
}

/** Page 51: simulate a road gradient. Resistance changes with speed inside the trainer. */
export function trackResistancePage(gradePercent: number, crr = CRR): Uint8Array {
  const g = Math.round((Math.min(200, Math.max(-200, gradePercent)) + 200) * 100);
  return Uint8Array.of(0x33, 0xff, 0xff, 0xff, 0xff, g & 0xff, g >> 8, Math.round(crr / 5e-5));
}

/** Page 49: hold a power whatever the cadence, in quarter watts. */
export function targetPowerPage(watts: number): Uint8Array {
  const p = Math.round(Math.min(MAX_TARGET_WATTS, Math.max(0, watts)) * 4);
  return Uint8Array.of(0x31, 0xff, 0xff, 0xff, 0xff, 0xff, p & 0xff, p >> 8);
}

/** Page 50: air resistance used by the trainer's own simulation. */
export function windResistancePage(air = AIR): Uint8Array {
  // Coefficient 0.01 kg/m, wind speed offset 127 km/h (still air), drafting factor 1.00.
  return Uint8Array.of(0x32, 0xff, 0xff, 0xff, 0xff, Math.min(186, Math.round(air * 100)), 127, 100);
}

/** Page 55: rider and bike weight, so the hills feel right for this rider. */
export function userConfigPage(riderKg: number, bikeKg: number): Uint8Array {
  const user = Math.round(riderKg * 100);
  const bike = Math.round(bikeKg * 20);
  const wheelCm = 70;
  return Uint8Array.of(0x37, user & 0xff, user >> 8, 0xff, 0x0f | ((bike & 0x0f) << 4), bike >> 4, wheelCm, 0x00);
}

/** Every ANT+ heart rate page ends with a running count of beats and the rate per minute. */
export function decodeHeartRatePage(p: Uint8Array): { beats: number; hr: number } {
  return { beats: p[6], hr: p[7] };
}
