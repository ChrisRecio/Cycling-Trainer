import * as THREE from 'three';
import type { Eyeline } from './eyeline';
import type { Placed, Shot, View } from './shown';

const FOV = 55; // degrees, up and down
const VIEWS: View[] = ['chase', 'rider', 'side', 'high'];

/** Moves the camera with the rider, or to where a replay wants it. */
export class Viewpoint {
  view: View = 'chase';
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.15, 14000);
  /** The way the camera faces, following the rider's own with a delay. */
  heading: number | null = null;
  /** A camera that stands away from the rider. */
  away: Shot | null = null;
  private pitch = 0;
  private eyeDrop = 0;

  next(): View {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length];
    return this.view;
  }

  /** Follow the answer of a director: a shot of its own, or one of the usual views. */
  take(shot: Shot | View | null): void {
    this.away = typeof shot === 'string' ? null : shot;
    if (typeof shot === 'string') this.view = shot;
  }

  /** Whether the rider's own body is in the picture. */
  get showsRider(): boolean { return !!this.away || this.view !== 'rider'; }

  move(me: Placed, dt: number, tuck: boolean): void {
    if (this.heading === null) { this.heading = me.heading; this.pitch = me.pitch; }
    const ease = Math.min(1, dt * 2.2);
    this.heading += Math.atan2(Math.sin(me.heading - this.heading), Math.cos(me.heading - this.heading)) * ease;
    this.pitch += (me.pitch - this.pitch) * ease;
    if (this.view === 'rider') this.eyeDrop += ((tuck ? 0.14 : 0) - this.eyeDrop) * Math.min(1, dt * 4);
    const { eye, look } = this.usual(this.heading, Math.tan(this.pitch));
    this.camera.position.copy(this.away?.eye ?? eye);
    this.camera.lookAt(this.away?.look ?? look);
    const fov = this.away?.fov ?? FOV;
    if (this.camera.fov === fov) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  /** Works out which of the land around the rider the camera can see. */
  aim(eyeline: Eyeline, me: Placed): void {
    const { camera } = this;
    const f = camera.getWorldDirection(new THREE.Vector3());
    // Looking down widens the view on the ground.
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect / Math.max(0.5, Math.hypot(f.x, f.z)));
    eyeline.aim(me.x + camera.position.x, me.y - camera.position.z, Math.atan2(-f.z, f.x), half);
  }

  /** What is drawn only close by goes around the rider, or around a camera that stands somewhere else. */
  middle(me: Placed): { x: number; y: number; z: number } {
    const { x, y, z } = this.camera.position;
    return this.away ? { x: me.x + x, y: me.y - z, z: me.z + y } : me;
  }

  /** Where the eye is and what it looks at in the views that ride along. `rise` is how fast the road climbs. */
  private usual(h: number, rise: number): { eye: THREE.Vector3; look: THREE.Vector3 } {
    const f = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h));
    const right = new THREE.Vector3(Math.sin(h), 0, Math.cos(h));
    const eye = new THREE.Vector3();
    const look = f.clone();
    switch (this.view) {
      case 'rider':
        eye.copy(f).multiplyScalar(0.25).setY(1.62 - this.eyeDrop);
        look.multiplyScalar(20).setY(1.0 + rise * 20);
        break;
      case 'side':
        eye.copy(right).multiplyScalar(-4.6).addScaledVector(f, 1.6).setY(1.35);
        look.multiplyScalar(0.3).setY(0.92);
        break;
      case 'high':
        eye.copy(f).multiplyScalar(-22).setY(13 - rise * 22);
        look.multiplyScalar(25).setY(rise * 25);
        break;
      default:
        eye.copy(f).multiplyScalar(-4.7).addScaledVector(right, -0.55).setY(2.05 - rise * 4.7);
        look.multiplyScalar(12).setY(1.05 + rise * 12);
    }
    return { eye, look };
  }
}
