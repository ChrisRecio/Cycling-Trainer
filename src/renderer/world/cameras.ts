import * as THREE from 'three';
import type { Playback } from '../../shared/replay';
import { hash } from './noise';
import { HALF } from './profile';
import type { Placed, Shot, View } from './shown';
import type { Director, World } from './world';

export const CAMERAS = [
  { id: 'auto', name: 'Mixed' }, { id: 'roadside', name: 'Roadside' }, { id: 'overhead', name: 'Overhead' },
  { id: 'chase', name: 'Behind' }, { id: 'side', name: 'Beside' }, { id: 'rider', name: 'Your eyes' },
] as const;
export type CameraChoice = (typeof CAMERAS)[number]['id'];

const PROGRAMME = ['roadside', 'chase', 'roadside', 'overhead', 'roadside', 'side'] as const;
const LENGTH = { roadside: 9, overhead: 10, chase: 6, side: 6 }; // seconds on screen
const PASS = 0.55; // share of a roadside shot after which the rider passes the camera
const REACH = 75; // metres at most from the rider to a camera beside the road
const CHEST = 1.0;
const RAD = Math.PI / 180;

interface Post { x: number; y: number; z: number }
interface Current { kind: keyof typeof LENGTH; from: number; until: number; post: Post | null; turn: number; high: number }

/** Chooses where a replay is filmed from. All it knows of time is the ride's own clock, so a jump there is a cut. */
export class Cameras implements Director {
  /** How many seconds of the ride pass in one on screen. */
  rate = 1;
  private wanted: CameraChoice = 'auto';
  private current: Current | null = null;
  private last = 0;
  private count = 0;

  constructor(private readonly ride: Playback) {}

  get choice(): CameraChoice { return this.wanted; }
  set choice(c: CameraChoice) { this.wanted = c; this.current = null; }

  aim(me: Placed, world: World): Shot | View {
    const { time } = this.ride;
    const jumped = time < this.last - 0.01 || time > this.last + Math.max(1, this.rate);
    this.last = time;
    const { wanted } = this;
    if (wanted !== 'auto' && wanted !== 'roadside' && wanted !== 'overhead') { this.current = null; return wanted; }
    let c = this.current;
    if (!c || jumped || time >= c.until || (c.post && Math.hypot(c.post.x - me.x, c.post.y - me.y) > REACH * 1.6)) {
      if (jumped) this.count = 0;
      c = this.next(wanted === 'auto' ? PROGRAMME[this.count % PROGRAMME.length] : wanted, world);
      this.count++;
      this.current = c;
    }
    if (c.post) return this.fromPost(c.post, me);
    return c.kind === 'overhead' ? this.fromAbove(c) : c.kind as View;
  }

  private next(kind: keyof typeof LENGTH, world: World): Current {
    const { time } = this.ride;
    const until = time + LENGTH[kind] * this.rate;
    const luck = hash(Math.round(time * 10), this.count);
    return { kind, from: time, until, post: kind === 'roadside' ? this.findPost(time, until, luck, world) : null, turn: luck - 0.5,
      high: 1 + 0.7 * hash(this.count, 5) };
  }

  /** A place on the verge that the rider is about to pass, with as few trees in the way as can be had. */
  private findPost(from: number, until: number, luck: number, world: World): Post {
    const { ride } = this;
    const { course } = ride;
    const now = ride.distanceAt(from);
    const seen = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].map((f) => {
      const p = course.centre(ride.distanceAt(from + (until - from) * f));
      return { ...p, z: p.z + CHEST };
    });
    const ahead = ride.distanceAt(from + (until - from) * PASS) - now;
    const pass = now + Math.sign(ahead) * Math.min(REACH, Math.abs(ahead));
    let best: Post | null = null;
    let least = Infinity;
    for (let k = 0; k < 6; k++) {
      const side = (k % 2 ? -1 : 1) * (luck < 0.5 ? 1 : -1);
      const d = pass - (Math.sign(ahead) || 1) * Math.floor(k / 2) * 7;
      const p = course.lane(d, side * (HALF + 2.1 + luck));
      const post = { x: p.x, y: p.y, z: Math.max(p.z, world.groundAt(p.x, p.y)) + 1.2 + hash(Math.round(d), 3) };
      const hidden = seen.filter((s) => Math.hypot(s.x - post.x, s.y - post.y) > 4 && world.hidden(post, s)).length;
      if (hidden < least) { best = post; least = hidden; }
      if (!least) break;
    }
    return best!;
  }

  /** Turns to follow the rider, and closes in on them while they are far away. */
  private fromPost(post: Post, me: Placed): Shot {
    const eye = new THREE.Vector3(post.x - me.x, post.z - me.z, me.y - post.y);
    const look = new THREE.Vector3(0, CHEST, 0);
    const away = eye.distanceTo(look);
    return { eye, look, fov: THREE.MathUtils.clamp((2 * Math.atan(2.7 / away)) / RAD, 11, 50) };
  }

  /** High up near the line of the road, so the woods beside it do not hide the rider. */
  private fromAbove(c: Current): Shot {
    const { ride } = this;
    const [a, b] = [-2.5, 2.5].map((s) => ride.course.centre(ride.distanceAt(ride.time + s * Math.max(1, this.rate / 2))));
    const road = Math.hypot(b.x - a.x, b.y - a.y) > 1 ? Math.atan2(b.y - a.y, b.x - a.x)
      : ride.course.segmentHeading(ride.distance) + (ride.dir > 0 ? 0 : Math.PI);
    const share = (ride.time - c.from) / (c.until - c.from);
    const at = road + Math.PI + c.turn + (c.turn > 0 ? -0.5 : 0.5) * share;
    const out = 11 * c.high;
    return {
      eye: new THREE.Vector3(Math.cos(at) * out, 20 * c.high, -Math.sin(at) * out),
      look: new THREE.Vector3(Math.cos(road) * 2, 0.5, -Math.sin(road) * 2), fov: 36,
    };
  }
}
