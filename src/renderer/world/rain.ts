import * as THREE from 'three';
import { Adrift, specks } from './adrift';

const DROPS = 5200;
const BOX = new THREE.Vector3(26, 13, 26); // metres of air around the camera that hold them
const FALL = 8.5; // m/s

/** Falling rain. The drops stay put in the world, so riding faster drives them at you. */
export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { drift: { value: new THREE.Vector3() }, slant: { value: new THREE.Vector3() } };
  private readonly air = new Adrift(BOX, this.uniforms.drift.value);

  constructor() {
    const g = specks(DROPS, [-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]);
    const box = `vec3(${BOX.toArray().map((v) => v.toFixed(1)).join(', ')})`;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 seed; uniform vec3 drift, slant; varying float vSee; varying vec2 vAt;
        void main() {
          vec3 p = (fract(seed.xyz + drift) - 0.5) * ${box} + cameraPosition;
          vec3 streak = slant * (0.75 + 0.5 * seed.w);
          vec3 view = normalize(p - cameraPosition);
          float away = distance(p, cameraPosition);
          vec3 side = normalize(cross(streak, view)) * max(0.0012, away * 0.0008);
          p += streak * position.y + side * position.x;
          vSee = smoothstep(0.6, 2.0, away) * (1.0 - smoothstep(7.0, 13.0, away));
          vAt = position.xy;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `varying float vSee; varying vec2 vAt;
        void main() {
          vec2 at = clamp(vAt, vec2(-1.0, 0.0), vec2(1.0)); // edge samples can lie a little outside the drop
          gl_FragColor = vec4(vec3(0.7, 0.76, 0.82),
            0.5 * vSee * (1.0 - at.x * at.x) * smoothstep(0.0, 0.3, at.y) * (1.0 - smoothstep(0.7, 1.0, at.y)));
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  /** `at` is where the rider is in the world, in metres: east, north and up. */
  update(at: { x: number; y: number; z: number }, dt: number): void {
    const v = this.air.move(at, dt, new THREE.Vector3(1.2, -FALL, 0.4)); // a light wind
    this.uniforms.slant.value.copy(v).multiplyScalar(-1 / 40); // as long as a camera's blur would draw them
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
