/** What a ride sounds like at one moment: a loudness from 0 to 1 for each voice, before the volume settings. */

export const VOLUMES = [
  { id: 'road', name: 'Wind and tyres' },
  { id: 'bike', name: 'Your chain and freewheel' },
  { id: 'riders', name: 'Riders near you' },
  { id: 'nature', name: 'Birds, trees and rain' },
] as const;
export type VolumeId = (typeof VOLUMES)[number]['id'];
export type Volumes = Record<VolumeId, number>;

export interface Heard {
  /** m/s */
  speed: number;
  cadence: number;
  power: number;
  drafting: boolean;
  /** Metres ahead of you (negative behind), metres to your right, and speed of the nearest rider. */
  other: { ahead: number; right: number; speed: number; coasting: boolean } | null;
}

export interface Levels {
  wind: number;
  /** Hz; faster air sounds brighter. */
  windTone: number;
  tyres: number;
  chain: number;
  /** Links a second passing over the chainring. */
  links: number;
  freewheel: number;
  /** Clicks a second. */
  clicks: number;
  other: number;
  otherPan: number;
  otherTone: number;
  otherClicks: number;
}

const TEETH = 50;
const PAWLS = 36;
const ROUND = 2.13; // metres per turn of a wheel
const HEARD = 30; // metres

const unit = (v: number) => Math.min(1, Math.max(0, v));

export function mix(h: Heard): Levels {
  const { speed, other } = h;
  const rolling = unit(speed / 1.5);
  const pedalling = h.cadence > 0;
  const near = other ? unit(1 - Math.hypot(other.ahead, other.right) / HEARD) : 0;
  const reach = other ? Math.hypot(other.ahead, other.right) : 0;
  return {
    wind: unit((speed / 17) ** 2) * (h.drafting ? 0.6 : 1),
    windTone: 220 + speed * 42,
    tyres: rolling * unit(0.15 + speed / 18),
    chain: pedalling ? rolling * (0.35 + 0.65 * unit(h.power / 350)) : 0,
    links: (h.cadence / 60) * TEETH,
    freewheel: pedalling ? 0 : rolling * unit(0.35 + speed / 20),
    clicks: (speed / ROUND) * PAWLS,
    // Loudest alongside, and only while they move.
    other: other ? (near * unit(other.speed / 9)) / (1 + reach / 4) : 0,
    otherPan: other ? Math.max(-0.8, Math.min(0.8, other.right / (1.5 + Math.abs(other.ahead)))) : 0,
    otherTone: other && other.ahead < -1 ? 900 : 1700, // ears face forwards
    otherClicks: other?.coasting ? (other.speed / ROUND) * PAWLS : 0,
  };
}
