/** Bluetooth LE payloads: Fitness Machine Service, heart rate and cycling power. */
import { MAX_TARGET_WATTS, type TrainerData, type TrainerLoad } from './fec';
import { ID, encodeAnt } from './antMessage';

export const UUID = {
  ftms: 0x1826, indoorBikeData: 0x2ad2, controlPoint: 0x2ad9,
  heartRate: 0x180d, heartRateMeasurement: 0x2a37,
  power: 0x1818, powerMeasurement: 0x2a63, speedCadence: 0x1816, speedCadenceMeasurement: 0x2a5b, machineStatus: 0x2ada,
  tacxFec: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
  tacxFecNotify: '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e',
  tacxFecWrite: '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e',
} as const;

/** Indoor Bike Data. Each flag bit says whether a field is present, in this fixed order. */
export function decodeIndoorBike(v: DataView): TrainerData {
  const flags = v.getUint16(0, true);
  const out: TrainerData = {};
  let at = 2;
  const has = (bit: number) => (flags & (1 << bit)) !== 0;
  if (!has(0)) { out.speed = v.getUint16(at, true) / 100 / 3.6; at += 2; }
  if (has(1)) at += 2; // average speed
  if (has(2)) { out.cadence = v.getUint16(at, true) / 2; at += 2; }
  if (has(3)) at += 2; // average cadence
  if (has(4)) at += 3; // total distance
  if (has(5)) at += 2; // resistance level
  if (has(6)) { out.power = Math.max(0, v.getInt16(at, true)); at += 2; }
  if (has(7)) at += 2; // average power
  if (has(8)) at += 5; // energy
  return out;
}

export const FTMS_REQUEST_CONTROL = Uint8Array.of(0x00);
export const FTMS_START = Uint8Array.of(0x07);

/** Set Indoor Bike Simulation Parameters: wind, gradient, rolling and air resistance. */
export function ftmsSimulation(gradePercent: number, crr = 0.005, cw = 0.39): Uint8Array {
  const out = new Uint8Array(7);
  const v = new DataView(out.buffer);
  v.setUint8(0, 0x11);
  v.setInt16(1, 0, true);
  v.setInt16(3, Math.round(Math.min(100, Math.max(-100, gradePercent)) * 100), true);
  v.setUint8(5, Math.round(crr * 10000));
  v.setUint8(6, Math.round(cw * 100));
  return out;
}

/** Set Target Power: hold these watts. Sending a gradient again ends it. */
export function ftmsTargetPower(watts: number): Uint8Array {
  const w = Math.round(Math.min(MAX_TARGET_WATTS, Math.max(0, watts)));
  return Uint8Array.of(0x05, w & 0xff, w >> 8);
}

export const ftmsLoad = (l: TrainerLoad): Uint8Array => ('watts' in l ? ftmsTargetPower(l.watts) : ftmsSimulation(l.grade, l.crr, l.air));

export function decodeHeartRate(v: DataView): number | null {
  const flags = v.getUint8(0);
  if ((flags & 0b110) === 0b100) return null; // the strap says it is not touching skin
  const bpm = flags & 1 ? v.getUint16(1, true) : v.getUint8(1);
  return bpm > 0 ? bpm : null;
}

/** Wrap an FE-C page for Tacx's Bluetooth service, which carries whole ANT messages. */
export function tacxFrame(page: Uint8Array): Uint8Array {
  return encodeAnt(ID.acknowledged, [5, ...page]);
}
