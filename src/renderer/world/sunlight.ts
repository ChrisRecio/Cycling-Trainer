import * as THREE from 'three';
import { snowShader, snowy } from './season';
import { light } from './sky';

/** How sunlight reaches things: shadows that soften with distance, and the shade of passing clouds. */

const NEAR = 10;
const FAR = 520;

/** Fits the sun's shadow camera to a square `reach` metres each way. The shader below counts on these numbers. */
export function fitShadow(camera: THREE.OrthographicCamera, reach: number): void {
  camera.left = camera.bottom = -reach;
  camera.right = camera.top = reach;
  camera.near = NEAR;
  camera.far = FAR;
}

/** Noise made by sums alone, without a picture: cells of random values, blended, at three sizes. */
export const NOISE = `
  float cellValue(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float softNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(cellValue(i), cellValue(i + vec2(1.0, 0.0)), f.x), mix(cellValue(i + vec2(0.0, 1.0)), cellValue(i + 1.0), f.x), f.y);
  }
  float layeredNoise(vec2 p) { return softNoise(p) * 0.57 + softNoise(p * 2.17 + 7.3) * 0.28 + softNoise(p * 4.9 + 3.1) * 0.15; }`;

/**
 * Where the drawn world lies in the real one, in metres: east, minus north, then seconds of wind, then height above the
 * sea. Shared by every material.
 */
export const worldAt = { x: 0, y: 0, z: 0, w: 0 };

/**
 * A shadow is sharp where it starts and blurs with the distance to what throws it, because the sun is a disc.
 * First look how far up the shade comes from, then blur by that much. Leaves and grass are too small and restless to show
 * the difference, and there are many layers of them, so materials with DAPPLED defined take only a few looks.
 */
const softShadow = (reach: number) => {
  const metre = 1 / (2 * reach); // of ground, in the shadow picture
  const deep = 1 / (FAR - NEAR); // of height towards the sun, in its depth
  const slope = Math.min(4, Math.hypot(light.sun.x, light.sun.z) / light.sun.y); // how fast flat ground falls away from the sun
  return `
        const float SUN_SIZE = ${light.sunSize.toFixed(4)};
        const float WIDEST = ${Math.min(1.6, light.sunSize * 40).toFixed(3)};
        float phi = dotNoise(gl_FragCoord.xy) * PI2;
        float start = shadowCoord.z - ${(0.05 * deep).toFixed(8)};
        #ifdef DAPPLED
        float dim = 0.0;
        for (int i = 0; i < 4; i++) dim += step(textureLod(shadowMap, shadowCoord.xy + discTap(i, 4, phi) * ${(0.14 * metre).toFixed(8)},
          0.0).r, start - ${(0.14 * slope * deep).toFixed(8)});
        shadow = 1.0 - dim / 4.0;
        #else
        float above = 0.0, blockers = 0.0;
        for (int i = 0; i < 8; i++) {
          vec2 tap = discTap(i, 8, phi) * WIDEST;
          float d = textureLod(shadowMap, shadowCoord.xy + tap * ${metre.toFixed(8)}, 0.0).r;
          if (d < start - length(tap) * ${(slope * deep).toFixed(8)}) { above += shadowCoord.z - d; blockers += 1.0; }
        }
        if (blockers > 7.5) shadow = 0.0; // deep in the shade
        else if (blockers > 0.0) {
          float blur = clamp(above / blockers * ${(1 / deep).toFixed(1)} * SUN_SIZE, ${(3.2 * reach).toFixed(1)} / shadowMapSize.x, WIDEST);
          float hidden = 0.0;
          for (int i = 0; i < 18; i++) {
            vec2 tap = discTap(i, 18, phi) * blur;
            hidden += step(textureLod(shadowMap, shadowCoord.xy + tap * ${metre.toFixed(8)}, 0.0).r,
              start - length(tap) * ${(slope * deep).toFixed(8)});
          }
          shadow = 1.0 - hidden / 18.0;
        }
        #endif`;
};

const DISC = `
  float dotNoise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  vec2 discTap(int i, int count, float turn) { float r = sqrt((float(i) + 0.5) / float(count)), a = float(i) * 2.399963 + turn;
  return r * vec2(cos(a), sin(a)); }
`;

const chunk = THREE.ShaderChunk as Record<string, string>;
const original = { shadows: chunk.shadowmap_pars_fragment, lights: chunk.lights_fragment_begin };

/** Writes the sunlight into every material made after this. `soft` needs a shadow map that can be read as plain depth. */
export function installSunlight(reach: number, soft: boolean): void {
  // The version of getShadow for plain depth is the last one in the file.
  const cut = original.shadows.lastIndexOf('float depth = textureLod( shadowMap, shadowCoord.xy, 0.0 ).r;');
  const end = original.shadows.indexOf('return mix( 1.0, shadow, shadowIntensity );', cut);
  chunk.shadowmap_pars_fragment = soft
    ? `${DISC}${original.shadows.slice(0, cut)}${softShadow(reach)}\n}\n${original.shadows.slice(end)}` : original.shadows;
  for (const name of ['standard', 'physical'] as const) (THREE.ShaderLib[name].uniforms as Record<string,
    THREE.IUniform>).worldAt = { value: worldAt };
  const { clouds } = light;
  chunk.fog_pars_fragment += `\n#ifdef USE_FOG\nuniform vec4 worldAt;${snowy() ? snowShader() : ''}\n#endif`;
  chunk.fog_pars_fragment += clouds ? `\n#ifdef USE_FOG\n${NOISE}
    // Kept off the road close by, so nobody rides for minutes in the dull.
    float cloudShade() {
      vec2 p = vHaze.xz + cameraPosition.xz + worldAt.xy;
      return 1.0 - 0.66 * smoothstep(60.0, 260.0, length(vHaze))
      * smoothstep(${(0.72 - clouds * 0.3).toFixed(3)}, ${(0.84 - clouds * 0.3).toFixed(3)}, layeredNoise(p / 620.0 + worldAt.z * vec2(0.0105, 0.004)));
    }\n#endif` : '';
  chunk.lights_fragment_begin = clouds
    ? original.lights.replace('getDirectionalLightInfo( directionalLight, directLight );',
      'getDirectionalLightInfo( directionalLight, directLight );\n#ifdef USE_FOG\ndirectLight.color *= cloudShade();\n#endif')
    : original.lights;
}
