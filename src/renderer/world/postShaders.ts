import { glsl, light } from './sky';

const REACH = 75; // metres of air that show sunbeams

/** Walks along the line of sight and counts how much of the air on it is in the sun. */
const BEAM = `  float beam(vec3 p) {
    float far = min(length(p), ${REACH.toFixed(1)});
    vec3 way = normalize(p);
    float lit = 0.0, last = 0.0, start = dotNoise(gl_FragCoord.yx + 17.0);
    for (int i = 0; i < 22; i++) {
      float k = (float(i) + start) / 22.0;
      float t = far * k * k; // finer steps close by
      vec3 s = (toSun * vec4(way * t, 1.0)).xyz;
      bool inside = all(greaterThan(s.xy, vec2(0.0))) && all(lessThan(s.xy, vec2(1.0)));
      float sun = inside ? step(s.z - 0.0004, textureLod(sunMap, s.xy, 0.0).r) : 1.0;
      lit += sun * (t - last); last = t;
    }
    return lit / ${REACH.toFixed(1)};
  }`;

/** Works out how dark corners are and how much sunlit air is in front of each spot. */
export const surroundings = (beams: boolean): string => `
  uniform sampler2D sunMap; uniform mat4 toSun; // from the camera to the sun's shadow picture
  uniform sampler2D depth; uniform mat4 projection, inverse; uniform vec2 size; varying vec2 vUv;
  vec3 at(vec2 uv) { vec4 p = inverse * vec4(vec3(uv, texture2D(depth, uv).r) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
  float dotNoise(vec2 q) { return fract(52.9829189 * fract(dot(q, vec2(0.06711056, 0.00583715)))); }
  ${beams ? BEAM : 'float beam(vec3 p) { return 0.0; }'}
  float open(vec3 p) {
    if (p.z < -160.0) return 1.0;
    vec2 e = 1.0 / size;
    vec3 r = at(vUv + vec2(e.x, 0.0)), l = at(vUv - vec2(e.x, 0.0)), u = at(vUv + vec2(0.0, e.y)), d = at(vUv - vec2(0.0, e.y));
    vec3 dx = abs(r.z - p.z) < abs(p.z - l.z) ? r - p : p - l;
    vec3 dy = abs(u.z - p.z) < abs(p.z - d.z) ? u - p : p - d;
    vec3 n = normalize(cross(dx, dy));
    float turn = dotNoise(gl_FragCoord.xy) * 6.2831853;
    float dark = 0.0;
    // Two sizes at once: the dark line where things touch, and the dimness under trees, eaves and riders.
    for (int i = 0; i < 16; i++) {
      float k = (float(i) + 0.5) / 16.0;
      float reach = (i % 2 == 0 ? 0.4 : 2.1) + 0.02 * -p.z;
      float a = turn + float(i) * 2.39996;
      vec2 off = vec2(cos(a), sin(a)) * sqrt(k) * reach * projection[1][1] / -p.z * 0.5 * vec2(size.y / size.x, 1.0);
      vec3 v = at(vUv + off) - p;
      float len2 = dot(v, v);
      dark += max(0.0, dot(v, n) / sqrt(len2 + 1e-4) - 0.12) * smoothstep(reach * reach * 2.2, 0.0, len2);
    }
    float light = pow(max(0.0, 1.0 - dark / 16.0 * 2.6), 1.4);
    return mix(light, 1.0, smoothstep(90.0, 160.0, -p.z));
  }
  void main() {
    vec3 p = at(vUv);
    gl_FragColor = vec4(open(p), clamp(-p.z / 160.0, 0.0, 1.0), beam(p), 1.0);
  }`;

/** Smooths the surroundings without crossing the edges of things. */
export const BLUR = `
  uniform sampler2D map; uniform vec2 along; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(map, vUv).rgb; vec2 sum = c.rb * 2.0; float w = 2.0;
    for (int i = 1; i < 4; i++) for (float s = -1.0; s < 2.0; s += 2.0) {
      vec3 t = texture2D(map, vUv + along * float(i) * s).rgb;
      float k = exp(-abs(t.g - c.g) * 160.0 / (0.25 + c.g * 12.0));
      sum += t.rb * k; w += k;
    }
    gl_FragColor = vec4(sum.x / w, c.g, sum.y / w, 1.0);
  }`;

/** Halves a picture, keeping only the bright parts the first time. */
export const SHRINK = `
  uniform sampler2D map; uniform vec2 texel; uniform float first; varying vec2 vUv;
  vec3 tap(vec2 o) { vec3 c = min(texture2D(map, vUv + o * texel).rgb, vec3(30.0));
  return first > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.25) : c; }
  void main() {
    vec3 c = tap(vec2(0.0)) * 0.25 + (tap(vec2(1.0, 1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, -1.0))) * 0.1875;
    if (first > 0.5) { float b = max(c.r, max(c.g, c.b)); c *= smoothstep(0.9, 2.6, b); }
    gl_FragColor = vec4(c, 1.0);
  }`;

/** Doubles a picture, to be added to the next size up. */
export const GROW = `
  uniform sampler2D map; uniform vec2 texel; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(map, vUv).rgb * 0.25;
    for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? 1.0 : -1.0, i % 2 == 0 ? 1.0 : -1.0) * texel;
    c += texture2D(map, vUv + o).rgb * 0.1875; }
    gl_FragColor = vec4(c, 1.0);
  }`;

/** Turns light into a picture: shade, sunbeams, glow, film response and the grade of the day. */
export function develop(beams: boolean): string {
  const { grade } = light;
  return `
  uniform sampler2D map, ao, glow; uniform float contact, exposure; uniform mat4 corner; varying vec2 vUv;
  // Stephen Hill's fit of the ACES film response.
  vec3 film(vec3 c) {
    c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
    c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
    return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
  }
  void main() {
    vec3 c = texture2D(map, vUv).rgb;
    vec4 near = texture2D(ao, vUv);
    float shade = mix(1.0, near.r, contact);
    float lum = dot(c, vec3(0.3, 0.59, 0.11));
    shade = mix(shade, 1.0, smoothstep(0.5, 1.6, lum) * 0.6); // sunlit surfaces lose less
    // Light bounces about in a corner, so it takes on the colour of what is there.
    vec3 own = clamp(mix(vec3(lum), c, 0.5) * 1.6, 0.0, 0.75);
    c *= max(vec3(shade), ((shade * (2.0404 * own - 0.3324) - 4.7951 * own + 0.6417) * shade + 2.7552 * own + 0.6903) * shade);
    ${beams ? `vec4 far = corner * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    float toSun = max(0.0, dot(normalize(far.xyz), ${glsl(light.sun)}));
    c += contact * near.b * ${glsl(light.hazeSun)} * ${(light.sunPower * light.beams * 0.1).toFixed(4)} * (0.35 + 1.1 * pow(toSun, 4.0) + 3.0 * pow(toSun, 24.0));` : ''}
    c += texture2D(glow, vUv).rgb * 0.045;
    c = film(c * exposure * 1.55);
    // The grade: tint the dark and the bright ends apart, then contrast around middle grey, then colour.
    c = c * mix(vec3(1.0), ${glsl(grade.highlights)}, smoothstep(0.02, 0.6, dot(c, vec3(0.3, 0.59, 0.11)))) + ${glsl(grade.shadows)}
      * (1.0 - c) * (1.0 - c);
    c = 0.18 * pow(max(c, vec3(0.0)) / 0.18, vec3(${grade.contrast.toFixed(3)}));
    c = mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, ${grade.saturation.toFixed(3)});
    c = 1.0 - (1.0 - min(c, vec3(0.85))) * exp(-max(c - 0.85, vec3(0.0)) / 0.15); // ease into white
    vec2 q = vUv - 0.5;
    c *= 1.0 - dot(q, q) * 0.28;
    c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
    gl_FragColor = vec4(c, 1.0);
  }`;
}
