import * as THREE from 'three';
import type { Water } from './water';

const SHARE = 0.5; // of the picture's width and height
const NEAR_ENOUGH = 600; // metres; lakes farther than this only show the sky

/** Draws the world a second time from below a lake's surface, for the lake to show. */
export class Mirror {
  private readonly target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  private readonly eye = new THREE.PerspectiveCamera();
  private readonly frustum = new THREE.Frustum();

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly water: Water) {
    water.reflect(this.target.texture);
  }

  resize(): void {
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2()).multiplyScalar(SHARE);
    this.target.setSize(Math.max(1, Math.round(s.x)), Math.max(1, Math.round(s.y)));
  }

  /** `hide` is what would never show in a lake beside the road. */
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]): void {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const lake = this.water.nearest(camera.position, this.frustum, NEAR_ENOUGH);
    this.water.choose(lake);
    if (!lake) return;
    const level = lake.position.y + (lake.userData.level as number);
    const { eye } = this;
    // The same view turned upside down in the water, then stood up again so faces keep their winding.
    eye.position.copy(camera.position).setY(2 * level - camera.position.y);
    const ahead = camera.getWorldDirection(new THREE.Vector3());
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    eye.up.set(-up.x, up.y, -up.z);
    eye.lookAt(eye.position.clone().add(ahead.setY(-ahead.y)));
    eye.near = camera.near;
    eye.far = camera.far;
    eye.updateMatrixWorld();
    eye.projectionMatrix.copy(camera.projectionMatrix);
    this.water.view.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
    cutAt(eye, level - 0.05);
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

    const { renderer: r } = this;
    const hidden = [...hide, ...this.water.meshes.map((m) => m.mesh)].filter((o) => o.visible);
    for (const o of hidden) o.visible = false;
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, eye);
    r.shadowMap.autoUpdate = shadows;
    for (const o of hidden) o.visible = true;
  }

  dispose(): void { this.target.dispose(); }
}

/** Tilts the near side of what a camera sees onto the water, so the lake bed is left out (Lengyel's oblique clipping). */
function cutAt(eye: THREE.PerspectiveCamera, level: number): void {
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -level).applyMatrix4(eye.matrixWorldInverse);
  const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const e = eye.projectionMatrix.elements;
  const q = new THREE.Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
  clip.multiplyScalar(2 / clip.dot(q));
  [e[2], e[6], e[10], e[14]] = [clip.x, clip.y, clip.z + 1, clip.w];
}
