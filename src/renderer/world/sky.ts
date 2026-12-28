import * as THREE from 'three';
import type { Weather } from '../../shared/weather';
import { look, snowy } from './season';

/** Sunlight, sky and haze. Everything outdoors shares the values here. */

export interface Light {
  sun: THREE.Vector3;
  sunColor: THREE.Color;
  sunPower: number;
  /** The colour far hills fade to, and the sky just above them. */
  haze: THREE.Color;
  /** Metres over which haze hides about two thirds of a hill. */
  hazeLength: number;
  /** What the haze turns to in front of the sun. */
  hazeSun: THREE.Color;
  zenith: THREE.Color;
  /** Thin white band along the horizon. */
  rim: THREE.Color;
  glow: THREE.Color;
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
  /** 0 for scattered clouds, 1 for a closed grey sky. */
  cover: number;
  /** Strength of the light from the whole sky. */
  sky: number;
  exposure: number;
  /** 0 for dry ground, 1 for rain. */
  wet: number;
  /** Whether it snows instead. */
  snowing?: boolean;
  /** Metres that a shadow's edge blurs for each metre between it and what throws it. */
  sunSize: number;
  /** How much of the land lies in the shade of passing clouds, 0 to 1. */
  clouds: number;
  /** How brightly the air itself shows sunbeams. */
  beams: number;
  /** Which picture of clouds fills the sky, and which way its light comes from. */
  panorama: { name: 'clouds' | 'clouds-low' | 'clouds-grey'; from: number };
  grade: Grade;
}

/** The last word on colour, as for a film: each weather has its own. */
export interface Grade {
  /** Colour added to the darkest and multiplied into the brightest parts. */
  shadows: THREE.Color;
  highlights: THREE.Color;
  contrast: number;
  saturation: number;
}

const from = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
const c = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

const LOW: Light['panorama'] = { name: 'clouds-low', from: Math.atan2(0.2, -0.93) };
const GREY: Light['panorama'] = { name: 'clouds-grey', from: Math.atan2(0.32, -0.4) };
const DAY: Light = {
  sun: from(-0.62, 0.62, 0.48), sunColor: c(1, 0.89, 0.72), sunPower: 5.6,
  haze: c(0.55, 0.7, 0.88), hazeLength: 4200, hazeSun: c(1, 0.88, 0.68),
  zenith: c(0.06, 0.2, 0.6), rim: c(0.86, 0.88, 0.88), glow: c(1, 0.85, 0.62),
  cloudLit: c(2.8, 2.576, 2.24), cloudShade: c(0.68, 0.78, 0.92), cover: 0, sky: 1.2, exposure: 1.06, wet: 0,
  sunSize: 0.0075, clouds: 0.4, beams: 0.12, panorama: { name: 'clouds', from: Math.atan2(0.48, -0.62) },
  grade: { shadows: c(-0.002, 0.001, 0.006), highlights: c(1.03, 1.0, 0.95), contrast: 1.07, saturation: 1.14 },
};
const LIGHTS: Record<Weather, Light> = {
  day: DAY,
  morning: {
    ...DAY, sun: from(0.86, 0.3, 0.42), sunColor: c(1, 0.8, 0.58), sunPower: 3.9,
    haze: c(0.66, 0.7, 0.76), hazeLength: 950, hazeSun: c(1.25, 0.98, 0.7),
    zenith: c(0.12, 0.25, 0.52), rim: c(0.98, 0.86, 0.72), glow: c(1, 0.78, 0.5),
    cloudLit: c(2.5, 2.05, 1.65), cloudShade: c(0.46, 0.5, 0.6), sky: 1.25,
    clouds: 0, beams: 0.32, panorama: LOW,
    grade: { shadows: c(0.004, 0.006, 0.016), highlights: c(1.05, 0.99, 0.9), contrast: 1.0, saturation: 1.06 },
  },
  evening: {
    ...DAY, sun: from(-0.93, 0.29, 0.2), sunColor: c(1, 0.62, 0.32), sunPower: 4.7,
    haze: c(0.74, 0.64, 0.56), hazeLength: 3000, hazeSun: c(1.35, 0.78, 0.4),
    zenith: c(0.08, 0.16, 0.4), rim: c(1.05, 0.72, 0.48), glow: c(1.1, 0.62, 0.28),
    cloudLit: c(2.7, 1.62, 0.95), cloudShade: c(0.46, 0.43, 0.46), sky: 1.6, exposure: 1.15,
    clouds: 0, beams: 0.38, panorama: LOW,
    grade: { shadows: c(0.004, 0.001, 0.007), highlights: c(1.08, 0.98, 0.84), contrast: 1.08, saturation: 1.16 },
  },
  overcast: {
    ...DAY, sun: from(-0.4, 0.85, 0.32), sunColor: c(1, 0.98, 0.95), sunPower: 0.7,
    haze: c(0.6, 0.64, 0.68), hazeLength: 2600, hazeSun: c(0.64, 0.67, 0.7),
    zenith: c(0.44, 0.48, 0.53), rim: c(0.72, 0.74, 0.76), glow: c(0.12, 0.12, 0.11),
    cloudLit: c(1.1, 1.12, 1.15), cloudShade: c(0.42, 0.46, 0.52), cover: 1, sky: 1.35, exposure: 1.05,
    sunSize: 0.13, clouds: 0, beams: 0, panorama: GREY,
    grade: { shadows: c(0.0, 0.002, 0.006), highlights: c(0.99, 1.0, 1.02), contrast: 1.06, saturation: 1.08 },
  },
  rain: {
    ...DAY, sun: from(-0.4, 0.85, 0.32), sunColor: c(0.95, 0.98, 1), sunPower: 0.3,
    haze: c(0.42, 0.46, 0.5), hazeLength: 1100, hazeSun: c(0.44, 0.48, 0.52),
    zenith: c(0.27, 0.3, 0.34), rim: c(0.5, 0.53, 0.56), glow: c(0.04, 0.04, 0.04),
    cloudLit: c(0.7, 0.73, 0.77), cloudShade: c(0.25, 0.28, 0.32), cover: 1, sky: 1.35, exposure: 1.15, wet: 1,
    sunSize: 0.13, clouds: 0, beams: 0, panorama: GREY,
    grade: { shadows: c(0.0, 0.004, 0.012), highlights: c(0.95, 1.0, 1.05), contrast: 1.08, saturation: 0.98 },
  },
};

/** The light of the ride being drawn. Set before a world is built, because its shaders are written from it. */
export let light: Light = DAY;
export function setWeather(w: Weather): void {
  const l = LIGHTS[w];
  const { grade } = l;
  light = { ...l, grade: { ...grade, highlights: grade.highlights.clone().multiply(look.warm),
    saturation: grade.saturation * look.saturation } };
  if (!snowy() || look.snowLine > 0) return;
  // Snow throws the light about, and a wet sky brings more of it.
  light.exposure *= 0.8;
  if (l.wet) light = { ...light, wet: 0, snowing: true, haze: c(0.6, 0.64, 0.69), hazeLength: 620, hazeSun: c(0.62, 0.66, 0.7),
    zenith: c(0.44, 0.47, 0.51), rim: c(0.62, 0.65, 0.68), cloudLit: c(0.95, 0.98, 1.02), cloudShade: c(0.42, 0.45, 0.49), sunPower: 0.45 };
}

export const glsl = (v: THREE.Color | THREE.Vector3) => `vec3(${v.toArray().map((x) => x.toFixed(5)).join(', ')})`;

/** Distant land fades to blue, and to gold towards the sun, instead of a flat colour. */
export function installHaze(): void {
  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vHaze;\n#endif';
  THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vHaze = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif';
  THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vHaze;\n uniform float fogDensity; uniform vec3 fogColor;\n#endif';
  THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
    float hazeDepth = length(vHaze);
    #ifdef CLEAR_AIR
      hazeDepth *= CLEAR_AIR;
    #endif
    float towardSun = max(0.0, dot(normalize(vHaze), ${glsl(light.sun)}));
    vec3 hazeTint = mix(fogColor, ${glsl(light.hazeSun)}, 0.45 * pow(towardSun, 5.0));
    vec3 hazeKeep = exp(-hazeDepth * fogDensity * vec3(0.8, 1.0, 1.35));
    gl_FragColor.rgb = gl_FragColor.rgb * hazeKeep + hazeTint * (1.0 - hazeKeep);
  #endif`;
}

export const haze = () => new THREE.FogExp2(light.haze, 1 / light.hazeLength);

/**
 * What is drawn first hides what comes after it, and hidden land and leaves then cost nothing.
 * So the picture is drawn from near to far, with the dearest surfaces last.
 */
export const ORDER = { road: 1, veil: 1.5, near: 2, pictures: 3, land: 4, farLand: 5, sky: 10 };

export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly uniforms;

  constructor(clouds: THREE.Texture) {
    const turn = (light.panorama.from - Math.atan2(light.sun.z, light.sun.x)) / (Math.PI * 2);
    clouds.generateMipmaps = false;
    clouds.minFilter = THREE.LinearFilter;
    clouds.wrapS = THREE.RepeatWrapping;
    this.uniforms = { clouds: { value: clouds }, drift: { value: 0 }, disc: { value: 1 } };
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false, uniforms: this.uniforms,
      vertexShader: `varying vec3 v;
        void main() { v = position; gl_Position = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.999999; }`,
      fragmentShader: `uniform sampler2D clouds; uniform float drift; uniform float disc; varying vec3 v;
        void main() {
          vec3 d = normalize(v);
          float h = max(d.y, 0.0);
          float s = max(dot(d, ${glsl(light.sun)}), 0.0);
          vec3 zenith = ${glsl(light.zenith)};
          vec3 low = ${glsl(light.haze)};
          vec3 col = mix(low, zenith, 1.0 - exp(-h * 3.1));
          col = mix(col, ${glsl(light.rim)}, 0.45 * exp(-h * 11.0));
          vec3 glow = ${glsl(light.glow)} * (0.16 * pow(s, 6.0) + 0.45 * pow(s, 60.0));
          col += glow;
          col += disc * ${(1 - light.cover).toFixed(1)} * ${glsl(light.glow)} * 45.0 * smoothstep(0.99985, 0.99995, s);
          vec2 at = vec2(atan(d.z, d.x) / 6.2831853 + 0.5 + drift + ${turn.toFixed(4)}, sqrt(asin(min(1.0, h)) / 1.5707963));
          vec3 c = texture2D(clouds, at).rgb;
          vec3 lit = c.r * ${glsl(light.cloudLit)} + c.g * ${glsl(light.cloudShade)};
          float far = exp(-h * 9.0);
          lit = mix(lit, low * 1.12, far * 0.75);
          col = mix(col, lit, c.b * (1.0 - 0.45 * far) * smoothstep(0.0, 0.03, h) * ${(1 - light.cover * 0.72).toFixed(3)});
          if (d.y < 0.0) col = mix(low, ${glsl(look.ground)}, smoothstep(0.0, -0.12, d.y)); // the ground's own glow
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = ORDER.sky;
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
