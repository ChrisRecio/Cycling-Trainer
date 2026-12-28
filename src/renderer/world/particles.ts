import * as THREE from 'three';
import { Adrift, specks } from './adrift';
import { look } from './season';
import { glsl, light } from './sky';

/** Small things in the air: pollen in the sun, falling leaves, and water thrown up by wet wheels. */

const SQUARE = [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0];
const vec = (v: THREE.Vector3) => `vec3(${v.toArray().map((n) => n.toFixed(1)).join(', ')})`;

/** Pollen and dust, seen mostly against the sun. */
export class Pollen {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { drift: { value: new THREE.Vector3() }, time: { value: 0 } };
  private readonly air: Adrift;

  constructor() {
    const box = new THREE.Vector3(22, 7, 22);
    this.air = new Adrift(box, this.uniforms.drift.value);
    this.mesh = new THREE.Mesh(specks(900, SQUARE), new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 seed; uniform vec3 drift; uniform float time; varying float vSee; varying vec2 vAt;
        void main() {
          vec3 p = (fract(seed.xyz + drift) - 0.5) * ${vec(box)} + cameraPosition;
          p += 0.12 * sin(time * (0.6 + seed.wxy) + seed.yzw * 40.0);
          vec4 v = viewMatrix * vec4(p, 1.0);
          float away = length(v.xyz);
          float size = max(0.0016 + 0.0022 * seed.w * seed.w, away * 0.0007);
          v.xy += position.xy * size;
          float toSun = max(0.0, dot(normalize(p - cameraPosition), ${glsl(light.sun)}));
          vSee = smoothstep(0.5, 1.6, away) * (1.0 - smoothstep(6.0, 11.0, away)) * (0.05 + 0.5 * pow(toSun, 3.0))
            * (0.6 + 0.4 * sin(time * 2.0 + seed.x * 50.0));
          vAt = position.xy;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `varying float vSee; varying vec2 vAt;
        void main() { gl_FragColor = vec4(${glsl(light.sunColor.clone().multiplyScalar(light.sunPower * 0.3))},
          vSee * smoothstep(1.0, 0.1, length(vAt))); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  update(at: { x: number; y: number; z: number }, dt: number, seconds: number): void {
    this.uniforms.time.value = seconds;
    this.air.move(at, dt, new THREE.Vector3(0.5, -0.05, 0.25));
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Leaves on their way down, where the road runs through woods. */
export class Leaves {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { drift: { value: new THREE.Vector3() }, time: { value: 0 }, woods: { value: 0 } };
  private readonly air: Adrift;

  constructor() {
    const hue = (k: number) => glsl(look.hues[k % look.hues.length].clone().multiplyScalar(0.16));
    const tint = look.leaves === 'turned' ? `mix(${hue(1)}, seed.z > 0.5 ? ${hue(3)} : ${hue(0)}, seed.y)`
      : 'mix(vec3(0.16, 0.2, 0.035), vec3(0.42, 0.24, 0.05), seed.y)';
    const box = new THREE.Vector3(44, 13, 44);
    this.air = new Adrift(box, this.uniforms.drift.value);
    this.mesh = new THREE.Mesh(specks(look.falling > 1 ? 420 : 150, SQUARE), new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.DoubleSide, fog: false,
      vertexShader: `attribute vec4 seed; uniform vec3 drift; uniform float time, woods; varying vec2 vAt; varying vec3 vTint;
        void main() {
          vec3 p = (fract(seed.xyz + drift) - 0.5) * ${vec(box)} + cameraPosition;
          float t = time * (1.4 + seed.w) + seed.x * 60.0;
          p += vec3(sin(t), 0.25 * sin(t * 2.0), cos(t * 0.8)) * 0.4; // side to side as they fall
          float roll = t * 1.7, tip = sin(t) * 1.1, turn = seed.y * 6.28 + time * 0.6;
          vec3 q = vec3(position.x * 0.55, position.y, 0.0) * (0.022 + 0.02 * seed.z);
          q = vec3(q.x * cos(roll), q.y, q.x * sin(roll));
          q = vec3(q.x, q.y * cos(tip) - q.z * sin(tip), q.y * sin(tip) + q.z * cos(tip));
          q = vec3(q.x * cos(turn) + q.z * sin(turn), q.y, q.z * cos(turn) - q.x * sin(turn));
          float shown = step(seed.w, woods) * step(0.8, distance(p, cameraPosition));
          vec3 n = normalize(vec3(sin(roll) * cos(turn), 0.6 + 0.4 * cos(roll), sin(tip)));
          float lit = 0.25 + 0.75 * abs(dot(n, ${glsl(light.sun)}));
          vTint = ${tint} * lit * ${glsl(light.sunColor.clone().multiplyScalar(0.25 + light.sunPower * 0.2))};
          vAt = position.xy;
          gl_Position = projectionMatrix * viewMatrix * vec4(p + q * shown, 1.0);
        }`,
      fragmentShader: `varying vec2 vAt; varying vec3 vTint;
        void main() {
          if (abs(vAt.x) > 1.0 - vAt.y * vAt.y) discard;
          gl_FragColor = vec4(vTint * (0.8 + 0.4 * smoothstep(0.1, 0.0, abs(vAt.x))), 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  /** `woods` is how thick the forest is here, 0 to 1. */
  update(at: { x: number; y: number; z: number }, dt: number, seconds: number, woods: number): void {
    const u = this.uniforms;
    u.time.value = seconds;
    u.woods.value += (woods - u.woods.value) * Math.min(1, dt * 0.5);
    this.mesh.visible = u.woods.value > 0.02;
    this.air.move(at, dt, new THREE.Vector3(0.9, -0.8, 0.4));
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Snowflakes, drifting down slowly. */
export class Snow {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = { drift: { value: new THREE.Vector3() }, time: { value: 0 } };
  private readonly air: Adrift;

  constructor() {
    const box = new THREE.Vector3(30, 14, 30);
    this.air = new Adrift(box, this.uniforms.drift.value);
    this.mesh = new THREE.Mesh(specks(6000, SQUARE), new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false,
      vertexShader: `attribute vec4 seed; uniform vec3 drift; uniform float time; varying float vSee; varying vec2 vAt;
        void main() {
          vec3 p = (fract(seed.xyz + drift) - 0.5) * ${vec(box)} + cameraPosition;
          p += 0.22 * sin(time * (0.7 + 0.8 * seed.wxy) + seed.yzw * 50.0);
          vec4 v = viewMatrix * vec4(p, 1.0);
          float away = length(v.xyz);
          v.xy += position.xy * max(0.007 + 0.01 * seed.w * seed.w, away * 0.0016);
          vSee = smoothstep(0.7, 2.2, away) * (1.0 - smoothstep(9.0, 15.0, away));
          vAt = position.xy;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: `varying float vSee; varying vec2 vAt;
        void main() { gl_FragColor = vec4(vec3(0.92, 0.95, 1.0), 0.85 * vSee * smoothstep(1.0, 0.35, length(vAt))); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }

  update(at: { x: number; y: number; z: number }, dt: number, seconds: number): void {
    this.uniforms.time.value = seconds;
    this.air.move(at, dt, new THREE.Vector3(0.8, -1.1, 0.35));
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

const RIDERS = 8;
const JETS = 180; // drops for each rider

/** Where a wheel throws water from: the group of the rider, and how fast they go in m/s. */
export interface Splash { group: THREE.Object3D; speed: number }

/** The fan of water behind each wheel on a wet road. */
export class Spray {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    time: { value: 0 }, speed: { value: new Float32Array(RIDERS) },
    place: { value: Array.from({ length: RIDERS }, () => new THREE.Matrix4()) },
  };

  /** `wheels` are where the wheels stand, along the bike, and `radius` their size in metres. */
  constructor(wheels: number[], radius: number) {
    const g = specks(RIDERS * JETS, SQUARE);
    g.setAttribute('jet', new THREE.InstancedBufferAttribute(new Float32Array(RIDERS * JETS).map((_, i) => Math.floor(i / JETS)), 1));
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false,
      vertexShader: `attribute vec4 seed; attribute float jet; uniform float time, speed[${RIDERS}]; uniform mat4 place[${RIDERS}]; varying float vSee; varying vec2 vAt;
        void main() {
          int who = int(jet + 0.5);
          float go = speed[who];
          float life = 0.32 + 0.2 * seed.w;
          float age = fract(time / life + seed.x) * life;
          float wheel = seed.y < 0.6 ? ${Math.min(...wheels).toFixed(3)} : ${Math.max(...wheels).toFixed(3)};
          // Drops leave the back of the tyre along its edge, moving with the bike.
          float a = 0.25 + 1.0 * seed.z;
          float side = fract(seed.w * 57.0) - 0.5;
          vec3 from = vec3(wheel - ${radius.toFixed(3)} * sin(a), ${radius.toFixed(3)} * (1.0 - cos(a)), side * 0.02);
          vec3 fly = vec3(-cos(a), sin(a), side * 0.35) * go * 0.42;
          vec3 p = from + fly * age + vec3(-0.12 * go * age, -4.9 * age * age, 0.0);
          vec4 v = viewMatrix * place[who] * vec4(p, 1.0);
          float size = 0.004 + 0.016 * age / life;
          v.xy += position.xy * size;
          vSee = smoothstep(3.0, 9.0, go) * (1.0 - age / life) * step(0.0, p.y);
          vAt = position.xy;
          gl_Position = vSee > 0.0 ? projectionMatrix * v : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: `varying float vSee; varying vec2 vAt;
        void main() { gl_FragColor = vec4(vec3(0.62, 0.68, 0.74), 0.34 * vSee * smoothstep(1.0, 0.2, length(vAt))); }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 19;
  }

  /** The riders nearest the camera come first. */
  update(riders: Splash[], seconds: number): void {
    const u = this.uniforms;
    u.time.value = seconds;
    for (let i = 0; i < RIDERS; i++) {
      const r = riders[i] as Splash | undefined;
      u.speed.value[i] = r?.speed ?? 0;
      if (!r) continue;
      r.group.updateMatrixWorld();
      u.place.value[i].copy(r.group.matrixWorld);
    }
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(RIDERS, riders.length) * JETS;
  }

  dispose(): void { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
