/** Road cycling physics: rider power against gravity, rolling resistance and air. */

export interface RiderBody { riderKg: number; bikeKg: number }

const G = 9.80665;
const DRIVETRAIN = 0.976;
const WHEEL_INERTIA = 1.014;
export const CRR = 0.004;
export const CDA = 0.32; // m², hands on the hoods
const BRAKE = 3; // m/s²

export function airDensity(elevation: number): number {
  return 1.225 * Math.exp(-elevation / 8500);
}

export interface StepInput {
  speed: number; // m/s
  power: number; // W
  grade: number; // fraction
  elevation: number;
  maxSpeed: number; // m/s, from the corners ahead
  draft: number; // 1 = no shelter, 0.7 = 30% less drag
}

/** Speed after `dt` seconds. */
export function stepSpeed(body: RiderBody, s: StepInput, dt: number): number {
  const mass = body.riderKg + body.bikeKg;
  const slope = Math.atan(s.grade);
  const drag = 0.5 * airDensity(s.elevation) * CDA * s.draft;
  const steps = Math.max(1, Math.ceil(dt / 0.05));
  const h = dt / steps;
  let v = s.speed;
  for (let i = 0; i < steps; i++) {
    const drive = (Math.max(0, s.power) * DRIVETRAIN) / Math.max(v, 1.2);
    const resist = mass * G * Math.sin(slope) + (v > 0.05 ? mass * G * CRR * Math.cos(slope) : 0) + drag * v * v;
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
