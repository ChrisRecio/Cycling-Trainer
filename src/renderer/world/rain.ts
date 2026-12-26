import * as THREE from 'three';

const DROPS = 5200;
const BOX = new THREE.Vector3(26, 13, 26); // metres of air around the camera that hold them
const FALL = 8.5; // m/s

/** Falling rain. The drops stay put in the world, so riding faster drives them at you. */
export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { drift: { value: new THREE.Vector3() }, slant: { value: new THREE.Vector3() } };
  private readonly moved = new THREE.Vector3();
  private last: { x: number; y: number; z: number } | null = null;

  constructor() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setIndex([0, 1, 2, 1, 3, 2]);
    const seeds = new Float32Array(DROPS * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = DROPS;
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
          gl_FragColor = vec4(vec3(0.7, 0.76, 0.82), 0.5 * vSee * (1.0 - at.x * at.x) * smoothstep(0.0, 0.3, at.y) * (1.0 - smoothstep(0.7, 1.0, at.y)));
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  /** `at` is where the rider is in the world, in metres: east, north and up. */
  update(at: { x: number; y: number; z: number }, dt: number): void {
    const v = new THREE.Vector3(1.2, -FALL, 0.4); // a light wind
    this.moved.addScaledVector(v, dt);
    if (this.last && dt > 0) {
      const ride = new THREE.Vector3(at.x - this.last.x, at.z - this.last.z, -(at.y - this.last.y));
      if (ride.length() < 60 * dt + 1) { this.moved.sub(ride); v.addScaledVector(ride, -1 / dt); }
    }
    this.last = { ...at };
    const d = this.uniforms.drift.value;
    for (const k of ['x', 'y', 'z'] as const) {
      this.moved[k] = ((this.moved[k] % BOX[k]) + BOX[k]) % BOX[k];
      d[k] = this.moved[k] / BOX[k];
    }
    this.uniforms.slant.value.copy(v).multiplyScalar(-1 / 40); // as long as a camera's blur would draw them
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
