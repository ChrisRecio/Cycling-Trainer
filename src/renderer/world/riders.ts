import * as THREE from 'three';
import type { Settings } from '../../shared/api';
import { botBike } from '../../shared/bikes';
import type { Course } from '../../shared/course';
import { drawnLook, HAIRS, HELMETS, JERSEYS, SKINS } from '../../shared/riderLook';
import type { RideSession } from '../../shared/session';
import { hasAeroBars } from './bike';
import { Cyclist, type CyclistLook, type RiderAssets } from './cyclist';
import { hash } from './noise';
import { MOVING } from './shade';
import { LANE, type Placed, type Shown } from './shown';

const IN_SIGHT = 700; // metres

const WOMEN = new Set(['Maya', 'Priya', 'Lucia', 'Ingrid', 'Aiko', 'Zoe', 'Clara', 'Nadia', 'Elise', 'Greta', 'Tara', 'Rosa', 'Anika',
  'Marie', 'Leila', 'Camille', 'Freya', 'Sofia']);
const ACCENTS = [0x16191d, 0xf1f1ee, 0x12343b, 0xd8dde0, 0x30363d];

/** Your own rider and bike, from your settings. */
export const ownLook = (s: Pick<Settings, 'bike' | 'bikeColor' | 'look'>): CyclistLook =>
  ({ ...drawnLook(s.look), bike: s.bike, frame: Number.parseInt(s.bikeColor.slice(1), 16) });

type Bot = RideSession['bots']['bots'][number];

/** What another rider wears and rides. The same rider always looks the same. */
function botLook({ name, color }: Bot, i: number): CyclistLook {
  const pick = <T>(list: readonly T[], k: number) => list[Math.floor(hash(i, k) * list.length)];
  const { bike, frame } = botBike(i);
  const accent = pick(ACCENTS, 21);
  return {
    jersey: color, accent, design: pick(JERSEYS, 25).id, bike, frame,
    // Long tails go with aero bars; elsewhere most helmets have vents.
    helmet: hasAeroBars(bike) && hash(i, 26) < 0.6 ? 'timetrial' : pick(HELMETS.slice(0, 2), 27).id,
    helmetColor: pick([color, color, accent, 0xf1f1ee, 0x16191d], 28),
    skin: pick(SKINS, 23).color, hair: pick(HAIRS, 24).color, female: WOMEN.has(name), shadows: true,
  };
}

/** Finds the spot on the road, as drawn, for a rider at a distance along it. */
export type Place = (course: Course, d: number, lane: number, way?: number) => Placed;

/** You, the riders around you and the ghost of an earlier ride. */
export class Riders {
  readonly player: Cyclist;
  /** Whether you are on the aero bars. It changes the look only. */
  tuck = false;
  private readonly bots: Cyclist[];
  private readonly ghost: Cyclist | null;

  constructor(private readonly assets: RiderAssets, private readonly place: Place, { bots, ghost }: Shown, mine: CyclistLook) {
    this.player = this.rider({ ...mine, shadows: true });
    this.bots = bots.bots.map((b, i) => this.rider(botLook(b, i), i));
    this.ghost = ghost && this.rider({ ...mine, ghost: true });
  }

  get groups(): THREE.Group[] { return this.all.map((c) => c.group); }

  /** Those that a lake is not worth mirroring. */
  get unmirrored(): THREE.Group[] { return [...this.bots, this.player].map((c) => c.group); }

  /** Moves everyone to where they are now. Positions are drawn relative to `me`. */
  update(session: Shown, me: Placed, dt: number, camera: THREE.Vector3, showPlayer: boolean): void {
    const time = session.running ? dt : 0;
    const { distance, course, speed, dir, input: { cadence, power } } = session;
    pose(this.player, me, me);
    this.player.group.visible = showPlayer;
    this.player.animate(time, {
      speed, cadence: cadence || (power > 0 ? 80 : 0), power, tuck: this.tuck, grade: dir * course.gradeAt(distance),
    });
    session.bots.bots.forEach((b, i) => this.moveBot(this.bots[i], b, session, me, time, camera));
    this.moveGhost(session, me, time, camera);
  }

  /** The riders whose wheels are on the road in sight, the nearest first. */
  onRoad({ speed, bots }: Shown): { group: THREE.Group; speed: number }[] {
    const others = bots.bots.map((b, i) => ({ group: this.bots[i].group, speed: b.speed })).filter((b) => b.group.visible)
      .toSorted((a, b) => a.group.position.lengthSq() - b.group.position.lengthSq());
    return this.player.group.visible ? [{ group: this.player.group, speed }, ...others] : others;
  }

  dispose(): void { for (const c of this.all) c.dispose(); }

  private get all(): Cyclist[] { return [this.player, ...this.bots, ...(this.ghost ? [this.ghost] : [])]; }

  private rider(look: CyclistLook, seed?: number): Cyclist {
    const c = new Cyclist(this.assets, look, undefined, seed);
    if (look.shadows) c.group.traverse((o) => o.layers.set(MOVING));
    return c;
  }

  private moveBot(rider: Cyclist, b: Bot, { course, distance, dir }: Shown, me: Placed, dt: number, camera: THREE.Vector3): void {
    const own = b.on ?? course; // riders who took another way at a junction
    const at = own.centre(b.d);
    rider.group.visible = own === course ? Math.abs(b.d - distance) < IN_SIGHT : Math.hypot(at.x - me.x, at.y - me.y) < IN_SIGHT;
    if (!rider.group.visible) return;
    // Move aside when level with you.
    const level = own === course && b.dir === dir ? Math.max(0, 1 - Math.abs(b.d - distance) / 5) : 0;
    const lane = b.offset + (b.offset < LANE ? -1 : 1) * Math.max(0, 0.9 - Math.abs(b.offset - LANE)) * level;
    pose(rider, this.place(own, b.d, lane, b.dir), me);
    rider.seenFrom(rider.group.position.distanceTo(camera));
    rider.cruise(dt, { speed: b.speed, cadence: b.cadence, power: b.power, grade: b.dir * own.gradeAt(b.d) });
  }

  private moveGhost({ ghost, time, distance, course, speed }: Shown, me: Placed, dt: number, camera: THREE.Vector3): void {
    if (!this.ghost) return;
    const d = ghost?.distanceAt(time) ?? Infinity;
    this.ghost.group.visible = Math.abs(d - distance) < IN_SIGHT;
    if (!this.ghost.group.visible) return;
    pose(this.ghost, this.place(course, d, 0.5), me);
    this.ghost.seenFrom(this.ghost.group.position.distanceTo(camera));
    this.ghost.cruise(dt, { speed, cadence: 82, grade: course.gradeAt(d) });
  }
}

function pose(c: Cyclist, p: Placed, me: Placed): void {
  c.group.position.set(p.x - me.x, p.z - me.z, -(p.y - me.y));
  c.group.rotation.set(0, p.heading, p.pitch, 'YXZ');
}
