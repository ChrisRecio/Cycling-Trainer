/**
 * A pretend Tacx Flux 2: the machine itself, without a radio. antStick.ts and bluetooth.ts put it on the air.
 *
 * What comes from published documents:
 * - Page layouts and flags: ANT+ Fitness Equipment profile (D00001231), as also implemented by GoldenCheetah
 *   (src/ANT/ANTMessage.cpp, ANT.h) and FortiusANT (pythoncode/antFE.py), which quote it.
 * - Order of pages: FortiusANT, which real head units and apps accept.
 * - 16% steepest slope and 2000 W: Garmin's figures for the Flux 2.
 *
 * What is ASSUMED, because nobody publishes it, is in ASSUMED below. Tests may rely on the app coping with these,
 * but passing them does not show that the real trainer behaves this way.
 */

const G = 9.80665;
const LIMIT = { grade: 16, watts: 2000 };

export const ASSUMED = {
  /** Seconds for the brake to cover about two thirds of a change. */
  brakeLag: 0.8,
  /** The most the brake can pull at the road, in newtons: about 300 W at 10 km/h. */
  brakeForce: 110,
  /** What it brakes for before anybody has told it the rider's weight. */
  weight: 75 + 10,
  /** Speed it wants before a spin-down. Riders report about 37 km/h. */
  spinDownSpeed: 37 / 3.6,
  /** The wheel is timed down to this speed. */
  spinDownEnd: 10 / 3.6,
  /** It gives up when the rider has not got up to speed, or keeps pedalling, for this long. */
  spinDownPatience: 90,
  /** Air drag sent on its own also makes it follow the road again, and any new load breaks a spin-down off. */
  loadEndsSpinDown: true,
  /** It asks for the rider's weight after it has been switched on. */
  asksForWeight: true,
};

const u16 = (p: ArrayLike<number>, at: number) => p[at] | (p[at + 1] << 8);
const lo = (v: number) => v & 0xff;
const hi = (v: number) => (v >> 8) & 0xff;

export type Target = { grade: number; air: number; crr: number } | { watts: number };
export type SpinDown = 'faster' | 'coast' | 'done' | 'failed';

export class Flux2 {
  readonly id = 41234;
  /** Rider: turns per minute, and metres of road per turn in the chosen gear. */
  cadence = 0;
  gear = 6;

  on = true;
  target!: Target;
  /** Weight it was told, in kg, or null. */
  weight!: number | null;
  /** Speed of its wheel in m/s. */
  speed = 0;
  /** What the brake pulls with, in newtons. */
  private force = 0;
  spinDown: SpinDown | null = null;
  needsCalibration = false;
  /** Hears of each stage of a spin-down. */
  onSpinDown: (s: SpinDown) => void = () => {};
  /** Everything it has been told, oldest first. */
  readonly heard: Uint8Array[] = [];

  private air!: number;
  private spinTime = 0;
  private spinFrom = 0;
  private results = 0;
  private result: SpinDown | null = null;
  private spinSeconds = 0;
  private turn = 0;
  private events = 0;
  private energy = 0;
  private metres = 0;
  private seconds = 0;

  constructor() { this.forget(); }

  /** Pulls the plug out and puts it back: it remembers nothing. */
  restart(): void { this.on = true; this.forget(); }

  private forget(): void {
    this.target = { grade: 0, air: 0.51, crr: 0.004 }; // the profile's own defaults
    this.air = 0.51;
    this.weight = null;
    this.spinDown = null;
    this.results = 0;
  }

  get watts(): number { return this.cadence > 0 ? Math.round(this.force * this.speed) : 0; }

  /** Newtons the brake should pull with at this speed, before its limits. */
  private get wanted(): number {
    const { target, speed } = this;
    if ('watts' in target) return target.watts / Math.max(speed, 0.5);
    const mass = this.weight ?? ASSUMED.weight;
    const grade = Math.min(LIMIT.grade, target.grade) / 100;
    return mass * G * (Math.sin(Math.atan(grade)) + target.crr) + 0.5 * target.air * speed * speed;
  }

  /** The brake cannot reach the target power at this speed. */
  get tooSlow(): boolean { return 'watts' in this.target && this.speed > 0 && this.wanted > ASSUMED.brakeForce; }

  /** Move on by `dt` seconds. */
  advance(dt: number): void {
    if (!this.on) { this.speed = 0; this.force = 0; return; }
    const push = (this.cadence * this.gear) / 60;
    // The freewheel lets the wheel run on when the pedals stop.
    if (push > 0 && push >= this.speed - 0.3) this.speed += (push - this.speed) * Math.min(1, dt / 0.5);
    else this.speed = Math.max(push, this.speed - dt * (this.spinDown === 'coast' ? 0.7 : 1.5));
    const pull = this.spinDown ? 5 : Math.min(ASSUMED.brakeForce, LIMIT.watts / Math.max(this.speed, 0.5), Math.max(0, this.wanted));
    this.force += (pull - this.force) * Math.min(1, dt / ASSUMED.brakeLag);
    this.seconds += dt;
    this.metres += this.speed * dt;
    this.followSpinDown(dt);
  }

  private followSpinDown(dt: number): void {
    if (this.spinDown !== 'faster' && this.spinDown !== 'coast') return;
    this.spinTime += dt;
    if (this.spinTime > ASSUMED.spinDownPatience) this.stage('failed');
    else if (this.spinDown === 'faster') {
      if (this.speed >= ASSUMED.spinDownSpeed) this.stage('coast');
    } else if (this.cadence > 0) this.spinFrom = this.spinTime;
    else if (this.speed <= ASSUMED.spinDownEnd) {
      this.spinSeconds = this.spinTime - this.spinFrom;
      this.needsCalibration = false;
      this.stage('done');
    }
  }

  private stage(s: SpinDown): void {
    this.spinDown = s;
    if (s === 'coast') this.spinFrom = this.spinTime;
    if (s === 'done' || s === 'failed') { this.results = 2; this.spinDown = null; this.result = s; }
    this.onSpinDown(s);
  }

  startSpinDown(): void { this.spinTime = 0; this.results = 0; this.result = null; this.stage('faster'); }

  setTarget(t: Target): void {
    if (this.spinDown && ASSUMED.loadEndsSpinDown) this.stage('failed');
    this.target = t;
  }

  /* ---------- FE-C pages, over ANT+ and Tacx's own Bluetooth service ---------- */

  /** A page arrived from the app. */
  take(p: Uint8Array): void {
    this.heard.push(p.slice());
    if (p[0] === 0x01) { if (p[1] & 0x80) this.startSpinDown(); return; }
    if (p[0] === 0x37) {
      const rider = u16(p, 1);
      const bike = (p[4] >> 4) | (p[5] << 4);
      this.weight = (rider === 0xffff ? 7500 : rider) / 100 + (bike === 0xfff ? 200 : bike) / 20;
      return;
    }
    if (p[0] === 0x31) this.setTarget({ watts: u16(p, 6) / 4 });
    else if (p[0] === 0x32) {
      this.air = p[5] === 0xff ? 0.51 : (p[5] / 100) * (p[7] === 0xff ? 1 : p[7] / 100);
      this.setTarget({ ...('grade' in this.target ? this.target : { grade: 0, crr: 0.004 }), air: this.air });
    } else if (p[0] === 0x33) {
      this.setTarget({ grade: u16(p, 5) === 0xffff ? 0 : u16(p, 5) / 100 - 200, crr: p[7] === 0xff ? 0.004 : p[7] * 5e-5, air: this.air });
    }
  }

  /** The next page it sends. */
  page(): Uint8Array {
    if (this.results) {
      this.results--;
      const ms = Math.round(this.spinSeconds * 1000);
      return this.result === 'done' ? Uint8Array.of(0x01, 0x80, 0, 0x5a, 0xff, 0xff, lo(ms), hi(ms)) : Uint8Array.of(0x01, 0, 0, 0x5a, 0xff, 0xff, 0xff, 0xff);
    }
    const turn = this.turn++;
    if (turn % 64 === 30 || turn % 64 === 31) return Uint8Array.of(0x50, 0xff, 0xff, 1, 89, 0, 0x7c, 0x0b); // made by Tacx
    if (turn % 64 >= 62) return Uint8Array.of(0x51, 0xff, 0xff, 1, lo(this.id), hi(this.id), 0, 0);
    if (this.spinDown && turn % 2) {
      const goal = Math.round(ASSUMED.spinDownSpeed * 1000);
      const quick = this.speed >= ASSUMED.spinDownSpeed;
      return Uint8Array.of(0x02, 0x80, (quick ? 0x80 : 0x40) | 0x20, 0x5a, lo(goal), hi(goal), 0xff, 0xff);
    }
    const state = (this.cadence > 0 ? 3 : 2) << 4;
    if (turn % 3 === 0) {
      const v = Math.round(this.speed * 1000);
      return Uint8Array.of(0x10, 25, lo(this.seconds * 4), lo(this.metres), lo(v), hi(v), 0xff, state | 0b0100);
    }
    const { watts } = this;
    this.events = (this.events + 1) & 0xff;
    this.energy = (this.energy + watts) & 0xffff;
    const status = (this.needsCalibration ? 1 : 0) | (this.weight === null && ASSUMED.asksForWeight ? 4 : 0);
    return Uint8Array.of(0x19, this.events, Math.round(this.cadence), lo(this.energy), hi(this.energy), lo(watts), hi(watts) | (status << 4), state | (this.tooSlow ? 1 : 0));
  }
}

/** A heart rate strap. */
export class Strap {
  readonly id = 777;
  on = true;
  worn = true;
  hr = 140;
  private beats = 0;

  advance(dt: number): void { if (this.worn) this.beats += (dt * this.hr) / 60; }
  page(): Uint8Array {
    const beats = Math.floor(this.beats);
    return Uint8Array.of(0x04, 0, 0, 0, 0, 0, beats & 0xff, this.hr);
  }
}
