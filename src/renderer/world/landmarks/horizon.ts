import * as THREE from 'three';
import { glsl, light } from '../sky';
import type { Point } from '../solid';

/** A great mountain beyond the edge of the drawn land, at its true bearing and height above the horizon. */
export class Horizon {
  readonly mesh: THREE.Mesh;

  constructor(private readonly at: Point, private readonly tall: number) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      vertexShader: 'varying vec2 vAt; void main() { vAt = vec2(position.x * 2.0, position.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vAt;
        float n1(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(fract(sin(i * 91.7) * 4375.5), fract(sin((i + 1.0) * 91.7) * 4375.5), f); }
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          vec4 h = fract(sin(vec4(dot(i, vec2(12.99, 78.2)), dot(i + vec2(1, 0), vec2(12.99, 78.2)), dot(i + vec2(0, 1), vec2(12.99, 78.2)),
            dot(i + 1.0, vec2(12.99, 78.2)))) * 43758.5);
          return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
        void main() {
          float x = abs(vAt.x);
          // A broad dome with long, slightly hollow flanks.
          float line = (0.985 - 0.06 * smoothstep(0.0, 0.06, x)) * exp(-pow(x / 0.40, 1.35)) + 0.05 * (n1(vAt.x * 13.0) - 0.5)
            * smoothstep(0.05, 0.3, x) + 0.018 * (n1(vAt.x * 47.0) - 0.5);
          float inside = 1.0 - smoothstep(line - 0.006, line + 0.006, vAt.y);
          vec2 fall = vec2(vAt.x * 9.0 / (1.15 - vAt.y), vAt.y * 5.0);
          float ridge = n2(fall * vec2(2.0, 1.0)) * 0.6 + n2(fall * vec2(5.0, 2.2) + 4.0) * 0.4;
          vec3 snow = mix(vec3(0.42, 0.52, 0.7), ${glsl(light.sunColor.clone().multiplyScalar(0.95))},
            smoothstep(0.3, 0.65, ridge + 0.25 * vAt.x * ${light.sun.x > 0 ? '1.0' : '-1.0'}));
          vec3 rock = vec3(0.16, 0.2, 0.27);
          vec3 col = mix(rock, snow, smoothstep(0.24, 0.5, vAt.y + 0.55 * (ridge - 0.5)));
          col = mix(col, ${glsl(light.haze)}, mix(0.92, 0.22, smoothstep(0.0, 0.7, vAt.y)));
          gl_FragColor = vec4(col, inside * smoothstep(0.02, 0.2, vAt.y));
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11; // straight after the sky
  }

  aim(me: { x: number; y: number; z: number }): void {
    const DRAWN = 11500;
    const [dx, dy] = [this.at[0] - me.x, this.at[1] - me.y];
    const away = Math.hypot(dx, dy);
    // The curve of the earth hides its foot; the air bends light a little way back over it.
    const drop = away ** 2 / (2 * 6371000 * 1.16);
    const scale = DRAWN / away;
    this.mesh.position.set(dx * scale, (-drop - me.z) * scale, -dy * scale);
    this.mesh.scale.set(34000 * scale, this.tall * scale, 1);
    this.mesh.rotation.y = Math.atan2(-dx, dy);
  }
}
