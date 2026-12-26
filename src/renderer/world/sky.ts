import * as THREE from 'three';

/** Sunlight, sky and haze. Everything outdoors shares the values here. */

export const SUN = new THREE.Vector3(-0.62, 0.62, 0.48).normalize(); // clouds.webp is lit from here too
export const SUN_COLOR = new THREE.Color(1, 0.9, 0.76);
export const SUN_POWER = 4.6;
const HAZE = new THREE.Color(0.56, 0.69, 0.84);
const HAZE_LENGTH = 4200; // metres over which haze hides about two thirds of a hill

const glsl = (c: THREE.Color | THREE.Vector3) => `vec3(${c.toArray().map((v) => v.toFixed(5)).join(', ')})`;

/** Distant land fades to blue, and to gold towards the sun, instead of a flat colour. */
export function installHaze(): void {
  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vHaze;\n#endif';
  THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vHaze = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif';
  THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vHaze;\n uniform float fogDensity; uniform vec3 fogColor;\n#endif';
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
    float hazeDepth = length(vHaze);
    float towardSun = max(0.0, dot(vHaze / max(hazeDepth, 0.001), ${glsl(SUN)}));
    vec3 hazeTint = mix(fogColor, vec3(1.0, 0.88, 0.68), 0.45 * pow(towardSun, 5.0));
    vec3 hazeKeep = exp(-hazeDepth * fogDensity * vec3(0.8, 1.0, 1.35));
    gl_FragColor.rgb = gl_FragColor.rgb * hazeKeep + hazeTint * (1.0 - hazeKeep);
  #endif`;
}

export const haze = () => new THREE.FogExp2(HAZE, 1 / HAZE_LENGTH);

export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms;

  constructor(clouds: THREE.Texture) {
    clouds.generateMipmaps = false;
    clouds.minFilter = THREE.LinearFilter;
    clouds.wrapS = THREE.RepeatWrapping;
    this.uniforms = { clouds: { value: clouds }, drift: { value: 0 }, disc: { value: 1 } };
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, uniforms: this.uniforms,
      vertexShader: `varying vec3 v;
        void main() { v = position; gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position.z = gl_Position.w * 0.999999; }`,
      fragmentShader: `uniform sampler2D clouds; uniform float drift; uniform float disc; varying vec3 v;
        void main() {
          vec3 d = normalize(v);
          float h = max(d.y, 0.0);
          float s = max(dot(d, ${glsl(SUN)}), 0.0);
          vec3 zenith = vec3(0.075, 0.2, 0.52);
          vec3 low = ${glsl(HAZE)};
          vec3 col = mix(low, zenith, 1.0 - exp(-h * 3.1));
          col = mix(col, vec3(0.86, 0.88, 0.88), 0.45 * exp(-h * 11.0));
          vec3 glow = vec3(1.0, 0.85, 0.62) * (0.16 * pow(s, 6.0) + 0.45 * pow(s, 60.0));
          col += glow;
          col += disc * vec3(1.0, 0.92, 0.78) * 45.0 * smoothstep(0.99985, 0.99995, s);
          vec2 at = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 + drift, sqrt(asin(min(1.0, h)) / 1.5707963));
          vec3 c = texture2D(clouds, at).rgb;
          vec3 lit = c.r * 1.6 * vec3(1.0, 0.92, 0.80) * 1.75 + c.g * vec3(0.42, 0.52, 0.66) * 1.02;
          float far = exp(-h * 9.0);
          lit = mix(lit, low * 1.12, far * 0.75);
          col = mix(col, lit, c.b * (1.0 - 0.45 * far) * smoothstep(0.0, 0.03, h));
          if (d.y < 0.0) col = mix(low, vec3(0.12, 0.15, 0.08), smoothstep(0.0, -0.12, d.y)); // the ground's own glow
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10; // after the land, so hidden sky costs nothing
  }

  /** The sky as light for everything under it. */
  environment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
    const scene = new THREE.Scene();
    this.uniforms.disc.value = 0;
    const { parent } = this.mesh;
    scene.add(this.mesh);
    const gen = new THREE.PMREMGenerator(renderer);
    const env = gen.fromScene(scene, 0, 0.1, 100);
    gen.dispose();
    this.uniforms.disc.value = 1;
    parent?.add(this.mesh);
    return env;
  }

  update(seconds: number): void { this.uniforms.drift.value = (seconds * 0.000012) % 1; }
}
