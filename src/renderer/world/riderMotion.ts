import * as THREE from 'three';
import { random } from '../../shared/bots';
import { BB, CRANK_R } from './bike';

/**
 * How a rider moves on the bike: legs that follow the pedals, arms that keep hold of the bars, and between them a
 * back, shoulders and head that never sit quite still. Everything is worked out in the bike's own axes, X forward,
 * Y up and Z to the right.
 */

export type Side = 'L' | 'R';
const SIDES = ['L', 'R'] as const;
/** Parts in the order the bones have in the body file, each after the one it hangs from. */
const UPPER = [
  'pelvis', 'lumbar', 'thorax', 'chest', 'neck', 'neck2', 'head',
  'clavL', 'uarmL', 'farmL', 'handL', 'clavR', 'uarmR', 'farmR', 'handR',
] as const;
type Upper = (typeof UPPER)[number];
type Part = Upper | `${'thigh' | 'shin' | 'foot'}${Side}`;
const PARTS: readonly Part[] = [...UPPER, 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];

interface Leg { hip: number[]; knee: number[]; ankle: number[]; pitch: number }
/** Where a part turns, with the hands on the hoods and tucked on the aero bars, and how far the tuck turns it. */
interface Joint { parent: Upper | null; at: number[]; tuckAt: number[]; tuckTurn: number[] }
export interface Skeleton { legs: Record<Side, Leg>; l1: number; l2: number; ankle: [number, number]; joints: Record<Upper, Joint> }

export interface Riding {
  /** Metres per second. */
  speed: number;
  cadence: number;
  /** Down on the aero bars, on bikes that have them. */
  tuck?: boolean;
  /** Slope of the road, 0.05 for 5% up. */
  grade?: number;
  /** Watts. Worked out roughly from speed and slope when left out. */
  power?: number;
}

const RAD = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const { clamp, lerp, smootherstep } = THREE.MathUtils;
const mod = (v: number, by: number) => ((v % by) + by) % by;
const vec = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
/** Moves `now` towards `goal`, about two thirds of the way in 1/`rate` seconds. */
const ease = (now: number, goal: number, rate: number, dt: number) => now + (goal - now) * (1 - Math.exp(-rate * dt));
const towards = (now: number, goal: number, most: number) => now + clamp(goal - now, -most, most);

/** Seconds to move between the grips and the aero bars, and to rise from the saddle. */
const TUCK_TIME = 1.5;
const RISE_TIME = 0.9;
/** A lean further than this looks like a fall. */
const MOST_BANK = 24 * RAD;

/** What makes one rider's way of sitting differ from the next one's. */
interface Habits { back: number; elbows: number; knees: number; heel: number; liveliness: number }
const PLAIN: Habits = { back: 0, elbows: 1, knees: 0.07, heel: 0, liveliness: 1 };

/** Middle joint between `a` and `c`, bent towards `pole`. */
export function bendAt(a: THREE.Vector3, c: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3): THREE.Vector3 {
  const u = c.clone().sub(a);
  const dist = Math.min(u.length(), l1 + l2 - 1e-3);
  u.normalize();
  const along = (l1 ** 2 - l2 ** 2 + dist ** 2) / (2 * dist);
  const side = pole.clone().addScaledVector(u, -pole.dot(u)).normalize();
  return a.clone().addScaledVector(u, along).addScaledVector(side, Math.sqrt(Math.max(0, l1 ** 2 - along ** 2)));
}

/** The turn that points X along `x`, with Z as near to `z` as possible. */
function facing(x: THREE.Vector3, z: THREE.Vector3): THREE.Quaternion {
  const a = x.clone().normalize();
  const b = new THREE.Vector3().crossVectors(z, a).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(a, b, new THREE.Vector3().crossVectors(a, b)));
}

/** Where the ankle and the pedal are, and how the foot tilts. */
export interface Foot { x: number; y: number; pitch: number; px: number; py: number }

/** One foot on its pedal: `turn` is the crank's angle, and `heel` lifts the heel, in radians. */
export function footAt(turn: number, heel: number, [fx, fy]: [number, number]): Foot {
  const pitch = (-14 - 9 * Math.sin(turn) - 4 * Math.cos(turn)) * RAD - heel;
  const px = BB.x + Math.cos(turn) * CRANK_R;
  const py = BB.y + Math.sin(turn) * CRANK_R;
  return { px, py, pitch, x: px + Math.cos(pitch) * fx - Math.sin(pitch) * fy, y: py + Math.sin(pitch) * fx + Math.cos(pitch) * fy };
}

export class RiderMotion {
  readonly bones = PARTS.map(() => new THREE.Bone());
  readonly inverses: THREE.Matrix4[];
  /** How far the bike leans to the right, in radians, from bends and from rocking under a standing rider. */
  bank = 0;
  readonly feet: Record<Side, Foot>;
  private readonly bone: Record<Part, THREE.Bone>;
  private readonly rest: Record<Part, THREE.Vector3>;
  private readonly tuckAt: Record<Upper, THREE.Vector3>;
  private readonly tuckTurn: Record<Upper, THREE.Quaternion>;
  private readonly luck: () => number;
  private readonly habits: Habits;
  private readonly phase: number;
  private seconds = 0;
  /** Radians per second the cranks turn. */
  private spin = 0;
  private working = 0;
  private effort = 0;
  private corner = 0;
  private slope = 0;
  /** 0 with hands on the hoods or grips, 1 tucked on the aero bars. */
  private tucked = 0;
  /** 0 in the saddle, 1 out of it. */
  private risen = 0;
  private up = false;
  private untilChange: number;
  private breath = 0;
  private glance = { yaw: 0, pitch: 0, left: 0, wait: 0 };
  private gaze = { yaw: 0, pitch: 0 };

  /** `pedal` is where the right crank starts, in radians. Riders with a `seed` each have habits of their own. */
  constructor(private readonly meta: Skeleton, public pedal: number, private readonly canTuck: boolean, seed?: number) {
    const luck = this.luck = random(seed === undefined ? 7 : 1000 + seed * 7919);
    const vary = (by: number) => (luck() * 2 - 1) * by;
    this.phase = luck() * 50;
    this.habits = seed === undefined ? PLAIN
      : { back: vary(4.5) * RAD, elbows: 1 + vary(0.5), knees: 0.07 + vary(0.09), heel: vary(5) * RAD, liveliness: 1 + vary(0.35) };
    this.untilChange = 3 + luck() * 9;
    this.glance.wait = 3 + luck() * 8;
    const { joints, legs } = meta;
    const at = (p: Part): number[] => {
      if (p in joints) return joints[p as Upper].at;
      const leg = legs[p.at(-1) as Side];
      return p.startsWith('thigh') ? leg.hip : p.startsWith('shin') ? leg.knee : leg.ankle;
    };
    const each = <K extends string, T>(keys: readonly K[], f: (k: K, i: number) => T) =>
      Object.fromEntries(keys.map((k, i) => [k, f(k, i)])) as Record<K, T>;
    this.bone = each(PARTS, (_, i) => this.bones[i]);
    this.rest = each(PARTS, (p) => vec(at(p)));
    this.tuckAt = each(UPPER, (p) => vec(joints[p].tuckAt));
    this.tuckTurn = each(UPPER, (p) => new THREE.Quaternion().fromArray(joints[p].tuckTurn));
    this.inverses = PARTS.map((p) => new THREE.Matrix4().setPosition(this.rest[p].clone().negate()));
    this.feet = { L: footAt(pedal + Math.PI, 0, meta.ankle), R: footAt(pedal, 0, meta.ankle) };
    this.update(0, { speed: 0, cadence: 0 });
  }

  /** Where a part's joint is now. */
  joint(p: Part): THREE.Vector3 { return this.bone[p].position; }

  get head(): THREE.Quaternion { return this.bone.head.quaternion; }

  /** Out of the saddle, wholly or partly. */
  get standing(): number { return this.risen; }

  /** `turning` is how fast the bike changes direction, in radians per second to the left. */
  update(dt: number, r: Riding, turning = 0): void {
    this.seconds += dt;
    const { speed, cadence, grade = 0 } = r;
    const power = r.power ?? (cadence > 0 ? Math.max(60, speed * (820 * grade + 4) + 0.2 * speed ** 3) : 0);
    this.turnCranks(dt, cadence);
    this.working = ease(this.working, cadence > 0 ? 1 : 0, 2.5, dt);
    this.effort = ease(this.effort, clamp(power / 320, 0, 1.25), 0.6, dt);
    this.slope = ease(this.slope, clamp(grade, -0.12, 0.15), 1.5, dt);
    this.corner = ease(this.corner, clamp(Math.atan((speed * turning) / 9.81), -MOST_BANK, MOST_BANK), 3.5, dt);
    this.tucked = towards(this.tucked, r.tuck && this.canTuck ? 1 : 0, dt / TUCK_TIME);
    this.chooseToStand(dt, r, power);
    this.breath += dt * lerp(0.27, 0.72, Math.min(1, this.effort)) * Math.PI * 2;
    this.lookAround(dt, turning);
    this.takeShape();
  }

  /** Legs take a moment to speed up. Coasting riders let the pedals come level and rest on them. */
  private turnCranks(dt: number, cadence: number): void {
    if (cadence > 0) {
      this.spin = ease(this.spin, (cadence / 60) * Math.PI * 2, 5, dt);
      this.pedal -= this.spin * dt; // clockwise seen from the right-hand side
      return;
    }
    const left = mod(this.pedal, Math.PI);
    if (left < 0.01 || left > Math.PI - 0.01) { this.spin = 0; return; }
    this.spin = Math.min(Math.max(this.spin - 7 * dt, 1.5), left * 5 + 0.1);
    this.pedal -= Math.min(left, this.spin * dt);
  }

  /** On steep climbs riders get up for a while, sit down again, and get up later. Sprints are ridden standing. */
  private chooseToStand(dt: number, { speed, cadence, tuck, grade = 0 }: Riding, power: number): void {
    this.untilChange -= dt;
    const sprint = power > 600;
    const reason = !tuck && this.tucked === 0 && speed > 1.2 && cadence > 20 && (sprint || (grade > 0.045 && cadence < 80));
    if (this.up && (!reason || (this.untilChange <= 0 && !sprint))) {
      this.up = false;
      this.untilChange = 16 + this.luck() * 30;
    } else if (!this.up && reason && (this.untilChange <= 0 || sprint)) {
      this.up = true;
      this.untilChange = 9 + this.luck() * 13;
    }
    this.risen = towards(this.risen, this.up ? 1 : 0, dt / RISE_TIME);
  }

  /** Mostly up the road and into bends, with a look at the computer or to the side now and then. */
  private lookAround(dt: number, turning: number): void {
    const g = this.glance;
    if (g.left > 0) g.left -= dt;
    else if ((g.wait -= dt) <= 0) {
      const down = this.luck() < 0.55;
      const way = this.luck() < 0.5 ? -1 : 1;
      g.yaw = down ? 0 : way * (14 + this.luck() * 20) * RAD;
      g.pitch = (down ? -17 : -2) * RAD;
      g.left = 1 + this.luck() * 1.2;
      g.wait = 6 + this.luck() * 15;
    }
    const on = g.left > 0 ? 1 - 0.5 * this.tucked : 0;
    this.gaze.yaw = ease(this.gaze.yaw, clamp(turning * 0.9, -0.4, 0.4) + g.yaw * on, 5, dt);
    this.gaze.pitch = ease(this.gaze.pitch, g.pitch * on, 5, dt);
  }

  private takeShape(): void {
    const { habits, working, effort, pedal: a, bone } = this;
    const tuck = smootherstep(this.tucked, 0, 1);
    const stand = smootherstep(this.risen, 0, 1);
    const life = habits.liveliness * working * (0.55 + 0.6 * Math.min(1, effort)) * (1 - 0.6 * tuck);
    const t = this.seconds + this.phase;
    const drift = (rate: number) => (Math.sin(t * rate) + Math.sin(t * rate * 0.618 + 2)) * 0.5;

    // The bike tips away from the foot that pushes, while the rider stays above it.
    const rock = -Math.cos(a + 0.35) * lerp(0.008, 0.125, stand) * life;
    this.bank = -this.corner + rock;
    for (const [i, s] of SIDES.entries()) this.feet[s] = footAt(a + (i ? 0 : Math.PI), habits.heel + 11 * RAD * stand, this.meta.ankle);

    const roll = -Math.sin(a - 0.3) * lerp(0.024, 0.07, stand) * life;
    const yaw = Math.sin(a) * lerp(0.022, 0.06, stand) * life;
    const breath = Math.sin(this.breath + 0.4 * Math.sin(this.breath)) * lerp(0.4, 1, Math.min(1, effort));
    const pitch = habits.back - this.slope * 0.35 * (1 - stand) - 2.5 * RAD * effort * (1 - stand) + drift(0.21) * 0.8 * RAD;
    const upright = new THREE.Quaternion().setFromAxisAngle(X, -rock * 0.85);
    const turned = (p: Upper, share: number, twist: number, lift: number) => bone[p].quaternion
      .setFromEuler(new THREE.Euler(roll * share, yaw * twist, pitch + lift, 'YXZ')).premultiply(upright)
      .multiply(new THREE.Quaternion().slerp(this.tuckTurn[p], tuck));

    turned('pelvis', 1, 1, 6 * RAD * stand);
    this.placeHips(stand, life, upright);
    turned('lumbar', 0.45, 0.4, 7 * RAD * stand);
    turned('thorax', -0.25, -0.3, 6 * RAD * stand + breath * 0.3 * RAD);
    turned('chest', -0.6, -0.8, 5 * RAD * stand + breath * 0.7 * RAD);
    bone.thorax.scale.setScalar(1 + 0.011 * breath);
    bone.chest.scale.setScalar(1 + 0.007 * breath);

    const { gaze } = this;
    const nod = Math.sin(2 * a) * 0.012 * life;
    // Hard work lets the head sink.
    const tilt = gaze.pitch + nod - 5 * RAD * effort * (1 - tuck) - this.slope * 0.4 + drift(0.37) * 1.5 * RAD;
    const swing = gaze.yaw + drift(0.29) * 2.5 * RAD;
    for (const [p, share] of [['neck', 0.3], ['neck2', 0.65], ['head', 1]] as const) {
      bone[p].quaternion.setFromEuler(new THREE.Euler(this.corner * 0.55 * share, swing * share, tilt * share + pitch * (1 - share), 'YXZ'))
        .premultiply(upright).multiply(new THREE.Quaternion().slerp(this.tuckTurn[p], tuck));
    }
    for (const p of UPPER.slice(1, 7)) this.hang(p);
    for (const s of SIDES) {
      this.moveArm(s, stand, life, tuck);
      this.moveLeg(s);
    }
  }

  /** Puts a part where the one it hangs from carries it. */
  private hang(p: Upper): void {
    const parent = this.meta.joints[p].parent!;
    this.bone[p].position.copy(this.carried(parent, this.rest[p]));
  }

  /** Where a point of the resting body is once `p` has moved. */
  private carried(p: Upper, point: THREE.Vector3): THREE.Vector3 {
    return point.clone().sub(this.rest[p]).applyQuaternion(this.bone[p].quaternion).add(this.bone[p].position);
  }

  private placeHips(stand: number, life: number, upright: THREE.Quaternion): void {
    const { pedal: a, meta, feet } = this;
    const at = this.bone.pelvis.position.copy(this.rest.pelvis);
    at.x += 0.15 * stand + Math.cos(2 * a) * 0.0015 * life;
    at.y += 0.045 * stand + Math.cos(2 * a) * lerp(0.0015, 0.014, stand) * life;
    at.z += Math.cos(a) * lerp(0.004, 0.022, stand) * life;
    at.applyQuaternion(upright);
    // Never so high that a foot would leave its pedal.
    const long = (meta.l1 + meta.l2) * 0.988;
    for (const s of SIDES) {
      const hip = this.carried('pelvis', this.rest[`thigh${s}`]);
      const flat = Math.hypot(hip.x - feet[s].x, hip.z - this.rest[`foot${s}`].z);
      at.y -= Math.max(0, hip.y - feet[s].y - Math.sqrt(long ** 2 - flat ** 2));
    }
  }

  /** The hands hold on, and the elbows give as the shoulders move. */
  private moveArm(s: Side, stand: number, life: number, tuck: number): void {
    const { bone, rest, tuckAt, tuckTurn, habits } = this;
    const out = s === 'R' ? 1 : -1;
    const [clav, uarm, farm, hand] = [`clav${s}`, `uarm${s}`, `farm${s}`, `hand${s}`] as const;
    // One hand goes to the aero bars, then the other, each over the top of the bar.
    const t = smootherstep(clamp(this.tucked * 1.35 - (s === 'R' ? 0.35 : 0), 0, 1), 0, 1);
    const pull = Math.max(0, Math.cos(this.pedal) * out) * life;
    const chest = bone.chest.quaternion.clone().multiply(new THREE.Quaternion().slerp(tuckTurn.chest, tuck).invert());
    bone[clav].quaternion.setFromAxisAngle(X, -out * pull * 0.05).premultiply(chest)
      .multiply(new THREE.Quaternion().slerp(tuckTurn[clav], tuck));
    this.hang(clav);
    this.hang(uarm);
    const shoulder = bone[uarm].position;
    const wrist = bone[hand].position.copy(rest[hand]).lerp(tuckAt[hand], t);
    wrist.y += Math.sin(Math.PI * t) * 0.05;
    bone[hand].quaternion.identity().slerp(tuckTurn[hand], t);

    const [l1, l2] = [rest[uarm].distanceTo(rest[farm]), rest[farm].distanceTo(rest[hand])];
    // The shoulder gives a little when the arm is stretched out.
    const stretch = shoulder.distanceTo(wrist) - (l1 + l2) * 0.995;
    if (stretch > 0) shoulder.addScaledVector(wrist.clone().sub(shoulder).normalize(), stretch);
    const between = (p: Upper) => rest[p].clone().lerp(tuckAt[p], t);
    const pole = between(farm).sub(between(uarm).add(between(hand)).multiplyScalar(0.5));
    pole.normalize().z += out * ((habits.elbows - 1) * (1 - t) * 0.6 + pull * 0.25 + stand * 0.35);
    const elbow = bone[farm].position.copy(bendAt(shoulder, wrist, l1, l2, pole));
    for (const [p, from, to, next] of [[uarm, shoulder, elbow, farm], [farm, elbow, wrist, hand]] as const) {
      const base = new THREE.Quaternion().slerp(tuckTurn[p], t);
      const was = rest[next].clone().sub(rest[p]).applyQuaternion(base).normalize();
      bone[p].quaternion.setFromUnitVectors(was, to.clone().sub(from).normalize()).multiply(base);
    }
  }

  private moveLeg(s: Side): void {
    const { bone, rest, meta, habits } = this;
    const out = s === 'R' ? 1 : -1;
    const [thigh, shin, foot] = [`thigh${s}`, `shin${s}`, `foot${s}`] as const;
    const hip = bone[thigh].position.copy(this.carried('pelvis', rest[thigh]));
    const { x, y, pitch } = this.feet[s];
    const ankle = bone[foot].position.set(x, y, rest[foot].z);
    // In a bend, coasting riders let the inner knee fall outwards.
    const open = clamp(-this.corner * out * 2.2, 0, 0.6) * (1 - this.working);
    const pole = new THREE.Vector3(1, 0.4, out * (habits.knees + open));
    const knee = bone[shin].position.copy(bendAt(hip, ankle, meta.l1, meta.l2, pole));
    const hinge = ankle.clone().sub(hip).cross(pole).normalize();
    const still = new THREE.Vector3(0, 0, 1);
    for (const [p, from, to, next] of [[thigh, hip, knee, shin], [shin, knee, ankle, foot]] as const) {
      const was = facing(rest[next].clone().sub(rest[p]), still);
      bone[p].quaternion.copy(facing(to.clone().sub(from), hinge)).multiply(was.invert());
    }
    bone[foot].quaternion.setFromAxisAngle(still, pitch - meta.legs[s].pitch);
  }
}
