import type { Wind } from './raceDay';

/**
 * Road cycling physics: rider power against gravity, rolling resistance and air. Rides are in still air.
 *
 * A direct-drive trainer measures power after the chain, so its reading is already what reaches the
 * road. Taking chain losses off again would make you slower than the same reading outdoors.
 */

export interface RiderBody {
  riderKg: number;
  bikeKg: number;
  /** Air drag area in m²: about 0.32 on the hoods, 0.25 on aero bars. */
  cda: number;
  /** Rolling resistance: about 0.004 on very smooth roads, 0.005 on ordinary asphalt. */
  crr: number;
}

const G = 9.80665;
const WHEEL_INERTIA = 1.014;
export const CRR = 0.005;
export const CDA = 0.32;
const BRAKE = 3; // m/s²

export function airDensity(elevation: number): number {
  return 1.225 * Math.exp(-elevation / 8500);
}

/** Air drag in kg/m, as trainers expect it: drag area times air density. Drag force is half of this times speed squared. */
export const airDrag = (body: RiderBody, elevation: number, draft = 1): number => body.cda * airDensity(elevation) * draft;

export interface StepInput {
  speed: number; // m/s
  power: number; // W
  grade: number; // fraction
  elevation: number;
  maxSpeed: number; // m/s, from the corners ahead
  draft: number; // 1 = no shelter, 0.7 = 30% less drag
  /** Only for working out a race-day time. */
  wind?: Wind;
  /** Air density as a share of the usual, likewise. */
  air?: number;
}

/** Speed after `dt` seconds. */
export function stepSpeed(body: RiderBody, s: StepInput, dt: number): number {
  const mass = body.riderKg + body.bikeKg;
  const slope = Math.atan(s.grade);
  const drag = 0.5 * airDrag(body, s.elevation, s.draft) * (s.air ?? 1);
  const { head, cross } = s.wind ?? { head: 0, cross: 0 };
  const steps = Math.max(1, Math.ceil(dt / 0.05));
  const h = dt / steps;
  let v = s.speed;
  for (let i = 0; i < steps; i++) {
    const drive = Math.max(0, s.power) / Math.max(v, 1.2);
    const resist = mass * G * Math.sin(slope) + (v > 0.05 ? mass * G * body.crr * Math.cos(slope) : 0) + drag
      * (s.wind ? Math.hypot(v + head, cross) * (v + head) : v * v);
    v += ((drive - resist) / (mass * WHEEL_INERTIA)) * h;
    if (v > s.maxSpeed) v = Math.max(s.maxSpeed, v - BRAKE * 2 * h);
    if (v < 0) v = 0; // riders put a foot down rather than roll backwards
  }
  return v;
}

/** Speed the rider would settle at, for time estimates and for tests. */
export function steadySpeed(body: RiderBody, power: number, grade: number, elevation = 0): number {
  let v = 5;
  for (let i = 0; i < 600; i++) {
    v = stepSpeed(body, { speed: v, power, grade, elevation, maxSpeed: 40, draft: 1 }, 0.5);
  }
  return v;
}
